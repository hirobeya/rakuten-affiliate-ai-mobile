import test from 'node:test';
import assert from 'node:assert/strict';
import { plan } from '../personal/scenes.mjs';
import { editorialProducts, editorialSource } from '../personal/editorial.mjs';
import { copyResult } from '../personal/copy.mjs';

test('A missing, contradictory or invalid fact blocks the entire scene', () => {
  for (const spec of [
    {kind:'bottle', dishwasher:'all', ml:550, gasket:true, lid:true},
    {kind:'binder', binding:'pressure', staples:false, release:'rub', sheets:7},
    {kind:'paperRoll', magnet:true, stopper:true, oneHand:true, diameterCm:10, heightCm:20}
  ]) {
    const render = facts => plan(facts,'sample','sample');
    const result = render(spec);
    assert.match(result.text, /あと50mL|約7枚|直径10cm・高さ20cm/);
    for (const [key,value] of Object.entries(spec)) {
      const {[key]:unused,...partial} = spec;
      assert.equal(render(partial),null);
      assert.equal(render({...spec,[key]:typeof value === 'boolean' ? !value : 0}),null);
    }
    assert.equal(render({...spec,caption:'愛用中'}),null);
  }
});

test('Every published listing keeps evidence separate and copy deterministic', () => {
  const products = editorialProducts();
  assert.ok(products.length >= 17);
  for (const {target,title} of products) {
    const body = {target,input:'C',provider:'yahoo',channel:'threads'};
    const source = editorialSource(body,{PERSONAL_FIXTURES:'false'});
    const output = copyResult(body,source);
    assert.ok(output?.text.includes(title), title);
    assert.equal(output.evidence,source.fact);
    assert.doesNotMatch(output.evidence,/仕事|部活|ボウル|会議|おすすめ/);
    assert.deepEqual(copyResult(body,source),output);
    assert.equal(copyResult({...body,edited:output.original+'愛用中'},source),null);
    assert.equal(copyResult(body,{...source,text:'fake'}),null);
  }
});

test('Personal UI parses as a module and returned names match picker values', async () => {
  const {spawnSync} = await import('node:child_process');
  const {readFileSync} = await import('node:fs');
  const check = spawnSync(process.execPath,['--input-type=module','--check'],{
    input:readFileSync(new URL('../public/personal.js',import.meta.url))
  });
  assert.equal(check.status,0,check.stderr.toString());
  for (const {target,title} of editorialProducts()) {
    const body = {target,input:'C',provider:'yahoo',channel:'threads'};
    assert.equal(copyResult(body,editorialSource(body,{PERSONAL_FIXTURES:'false'})).title,title);
  }
});
