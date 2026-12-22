import express from 'express';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { isValidId } from '../utils/id.js';
import { changeCrew, options, grants, fail } from '../services/crew-admin.service.js';
import { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import { details, list } from '../controllers/crew-directory.controller.js';

const router = Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
}, authenticate, requirePermission('crews.read'));

router.get('/', list);
router.get('/admin-options',async (req,res) => {
  const id = req.query.crew_id;
  if (Object.keys(req.query).some(k=>k!=='crew_id') || (id!==undefined && !isValidId(id))) fail();
  res.json({success:true,message:'Crew options retrieved.',data:await options(req.user,id)});
});
router.get('/:id', details);

for (const [method,path,action,message] of [
  ['post','/','create','Crew created.'],
  ['patch','/:id','update','Crew updated.'],
  ['post','/:id/deactivate','deactivate','Crew deactivated.'],
  ['post','/:id/members','add_member','Membership added.'],
  ['patch','/:id/members/:member','end_member','Membership end recorded.'],
  ['post','/:id/leader','assign_leader','Crew leader appointed.'],
]) {
  router[method](path,trustedRequest,requirePermission('crews.'+grants[action]),
    express.json({limit:'8kb',verify(req,res,bytes) { if (!bytes.length) fail(); }}),
    async (req,res) => {
      const {id,member} = req.params;
      const expected = req.get('If-Match');
      if (Object.keys(req.query).length || !Object.values(req.params).every(isValidId) ||
          (id && !/^"[0-9]{1,10}"$/.test(expected))) fail();
      const data = await changeCrew(req.user,action,id,member,expected,req.body);
      res.status(['create','add_member'].includes(action)?201:200).json({success:true,message,data});
    });
}

export default router;
