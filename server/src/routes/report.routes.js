import express, { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { catalog, report } from '../services/report.service.js';

const router = Router();
router.use((req,res,next) => {
  res.set('Cache-Control','no-store');
  next();
},authenticate);
router.get('/',async (req,res) => {
  res.json({success:true,message:'Available reports.',data:await catalog(req.user)});
});
router.get('/:type',async (req,res) => {
  const data = await report(req.user,req.params.type,req.query);
  res.json({success:true,message:'Report retrieved.',data});
});
router.post('/:type/export',trustedRequest,express.json({limit:'2kb'}),async (req,res) => {
  if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length || Object.keys(req.query).length>4) {
    return res.status(400).json({success:false,message:'Invalid request.',data:null});
  }
  const csv = await report(req.user,req.params.type,req.query,true);
  res.attachment(req.params.type+'.csv').type('text/csv').send(csv);
});
export default router;
