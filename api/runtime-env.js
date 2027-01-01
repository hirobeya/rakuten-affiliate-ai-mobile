'use strict';
const {isModeAPreview,isApprovedDeployment}=require('../lib/mode-a-preview');

module.exports=function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  const modeA=isModeAPreview();
  const personalSearch=modeA&&process.env.URENAVI_PERSONAL_SEARCH_ENABLED==='true';
  return res.status(200).json({
    preview:process.env.VERCEL_ENV === 'preview',
    ...(modeA?{modeA:true,personalSearch}:{}),
    ...(personalSearch?{personalSearchReady:isApprovedDeployment(process.env.RAKUTEN_AFFILIATE_ID)}:{})
  });
};
