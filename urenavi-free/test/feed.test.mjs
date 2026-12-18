import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {personalWorker} from '../personal-worker.mjs';
import {editorialProducts} from '../personal/editorial.mjs';
const origin = 'https://urenavi-personal.test-team.workers.dev';
const app = personalWorker({auth:async()=> 'test-owner'});
const make = (category,props) => {
  const model = randomUUID();
  return {'@type':'Product',brand:'検証用',model,category,name:'検証用 '+category+' '+model,
    offers:{url:'https://store.shopping.yahoo.co.jp/test/'+model+'.html'},
    url:'https://maker.example/'+model,additionalProperty:props.map(([name,value,unitText]) =>
      ({'@type':'PropertyValue',name,value,unitText}))};
};
const rows = [
  make('折りたたみ傘',[['収納時全長',23,'cm'],['重量',185,'g'],['親骨の長さ',55,'cm']]),
  make('収納ボックス',[['積み重ね',true],['積み重ね時の前開き',true],['外寸幅',38,'cm'],['外寸奥行',42,'cm'],['外寸高さ',25,'cm']])
];
function environment(products,changes={}) {
  const raw=JSON.stringify(products);
  return {PERSONAL_ORIGIN:origin,PERSONAL_FIXTURES:'false',PERSONAL_SUPPLIER_JSON:raw,
    PERSONAL_SUPPLIER_GRANT:JSON.stringify({sha256:createHash('sha256').update(raw).digest('hex'),
      host:'maker.example', license:'test fixture', source:'independent-supplier',until:Date.now()+60000,
      analysis:true,generation:true,cache:true,storage:true,social:true,affiliate:true,threads:true,instagram:true,...changes})};
}
const post = (env,body) => app.fetch(new Request(origin+'/api/personal-copy',{method:'POST',
  headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)}),env);
test('Unregistered supplier SKUs from one export reach review and copy with no product registry edits',async()=>{
  const env=environment(rows);
  const list=(await (await app.fetch(new Request(origin+'/api/personal-status'),env)).json()).editorial;
  for(const [i,row] of rows.entries()){
    const target=row.offers.url;
    assert.ok(!editorialProducts().some(x=>x.target===target));
    assert.equal(list.find(x=>x.target===target).title,row.name);
    const input={input:'C',channel:'threads',provider:'yahoo',target};
    const draft=await (await post(env,input)).json();
    assert.match(draft.text,[/通勤バッグ[\s\S]*23cm[\s\S]*185g[\s\S]*55cm/,/取りたいもの[\s\S]*上の箱[\s\S]*38×奥行42×高さ25cm/][i]);
    assert.equal(draft.maker,row.url);
    const copy={...input,action:'copy',edited:draft.original,reviewKey:draft.reviewKey};
    assert.equal((await (await post(env,copy)).json()).text,draft.text);
    assert.equal((await post(environment(rows,{until:0}),copy)).status,409);
    assert.equal((await post(env,{...copy,edited:draft.original+'使ってみた'})).status,409);
  }
});
test('Unlicensed, conflicting, ambiguous, incomplete or changed sources stay closed',()=>{
  const count=editorialProducts().length;
  const bad=patch=>environment([{...rows[0],...patch}]);
  const props=rows[0].additionalProperty;
  for(const env of [
    ...['analysis','generation','cache','storage','social','affiliate','threads','instagram'].map(k=>environment(rows,{[k]:false})),
    environment(rows,{sha256:'other'}),environment([...rows,rows[0]]),environment(rows,{license:''}),
    bad({name:'mismatch'}),bad({url:'https://maker.example.evil.example/'}),
    bad({additionalProperty:props.slice(1)}),bad({additionalProperty:[...props,props[0]]}),
    bad({additionalProperty:[{...props[0],unitText:'mm'},...props.slice(1)]}),
    bad({additionalProperty:[{...props[0],value:99},...props.slice(1)]})
  ]) assert.equal(editorialProducts(env).length,count);
});


test('licensed independent measured facts automate previously unsupported categories without manual notes', async()=>{
  const row = {'@type':'Product',brand:'検証用',model:'M650',category:'マウス',name:'検証用 マウス M650',
    url:'https://maker.example/m650',offers:{url:'https://store.shopping.yahoo.co.jp/test/m650.html'},
    additionalProperty:[{'@type':'PropertyValue',name:'重量',value:101,unitText:'g'}]};
  const env=environment([row]);
  const input={input:'C',provider:'yahoo',channel:'threads',target:row.offers.url};
  const response=await (await post(env,input)).json();
  assert.match(response.text,/101g/);
  assert.equal(response.plan.posts.length,3);
  assert.equal((await (await post(env,{...input,action:'copy',edited:response.original,reviewKey:response.reviewKey})).json()).text,response.text);
  for (const properties of [
    [...row.additionalProperty,{...row.additionalProperty[0],value:200}],
    [{...row.additionalProperty[0],unitText:'unknown'}],
    [{'@type':'PropertyValue',name:'外寸幅',value:20,unitText:'cm'}]
  ]) assert.equal((await post(environment([{...row,additionalProperty:properties}]),input)).status,400);
  assert.equal((await post(environment([row],{social:false}),input)).status,400);
});
