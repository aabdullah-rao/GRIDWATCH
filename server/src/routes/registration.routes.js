import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import env from '../config/env.js';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { administrator } from '../controllers/employee.controller.js';
import { isValidId } from '../utils/id.js';
import { requestAccount, requests, decide, complete, reviewKeys, fail } from '../services/registration.service.js';

const router = Router();
const json = express.json({limit:'16kb'});
const limit = () => rateLimit({
  windowMs:env.LOGIN_WINDOW_SECONDS*1000,limit:env.LOGIN_RATE_LIMIT,
  standardHeaders:'draft-8',legacyHeaders:false,
  validate:{xForwardedForHeader:false,forwardedHeader:false},
  message:{success:false,message:'Too many attempts. Try again later.',data:null},
});
router.use((req,res,next)=>{
  res.set('Cache-Control','no-store');
  if (Object.keys(req.query).length && req.method!=='GET') fail();
  next();
});
router.post('/requests',trustedRequest,limit(),json,async (req,res)=>{
  await requestAccount(req.body);
  res.status(202).json({success:true,message:'If eligible, your request will be reviewed by an Administrator.',data:null});
});
router.post('/complete',trustedRequest,limit(),json,async (req,res)=>{
  await complete(req.body);
  res.status(201).json({success:true,message:'Account created. Sign in with your approved role.',data:null});
});
router.use(authenticate,administrator,...reviewKeys.map(requirePermission));
router.get('/requests',async (req,res)=>{
  res.json({success:true,message:'Requests retrieved.',data:await requests(req.user.user_id,req.query)});
});
for (const action of ['approve','reject','revoke']) {
  router.post('/requests/:id/'+action,trustedRequest,json,async (req,res)=>{
    if (!isValidId(req.params.id)) fail();
    const data = await decide(req.user.user_id,req.params.id,action,req.body);
    res.json({success:true,message:'Decision recorded.',data});
  });
}
export default router;
