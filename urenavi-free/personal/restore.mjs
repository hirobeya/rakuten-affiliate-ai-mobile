// Restore testing targets a fresh database with the personal migration already applied.
export async function restoreSnapshot(database, snapshot, owner) {
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.posts) || !Array.isArray(snapshot.results) ||
      !owner || snapshot.owner !== owner) throw new Error('Invalid restore snapshot');
  const counts = await database.prepare(`SELECT (SELECT COUNT(*) FROM posts) +
    (SELECT COUNT(*) FROM results) AS total`).first();
  if (counts.total !== 0) throw new Error('Restore target must be empty');
  const pending = [...snapshot.posts];
  const seen = new Set();
  const statements = [];
  while (pending.length) {
    const index = pending.findIndex(row => !row.reintro_of || seen.has(row.reintro_of));
    if (index < 0) throw new Error('Missing reintroduction source');
    const [row] = pending.splice(index, 1);
    if (seen.has(row.post_id) || !/^[a-f0-9]{64}$/.test(row.fingerprint ?? '')) throw new Error('Invalid post receipt');
    const parent = row.reintro_of && snapshot.posts.find(item => item.post_id === row.reintro_of);
    if (parent && (!row.item_key || parent.state !== 'posted' ||
      ['source', 'item_key', 'channel'].some(key => row[key] !== parent[key]))) throw new Error('Invalid reintroduction');
    seen.add(row.post_id);
    statements.push(database.prepare(`INSERT INTO posts
      (post_id,owner_id,operation_id,fingerprint,source,item_key,title,channel,state,reintro_of,target_url,post_url,created_at,submitted_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(row.post_id, owner, row.operation_id, row.fingerprint, row.source,
    row.item_key, row.title, row.channel, row.state, row.reintro_of, row.target_url, row.post_url,
    row.created_at, row.submitted_at));
  }
  for (const row of snapshot.results) {
    statements.push(database.prepare(`INSERT INTO results
      (owner_id,provider,report_period,confirmed_count,confirmed_amount,observed_at)
      VALUES (?,?,?,?,?,?)`).bind(owner, row.provider, row.report_period, row.confirmed_count, row.confirmed_amount, row.observed_at));
  }
  if (statements.length) await database.batch(statements);
  return { posts: snapshot.posts.length, results: snapshot.results.length };
}
