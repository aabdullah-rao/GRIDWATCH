import { Router } from 'express';
import authenticate from '../middleware/auth.middleware.js';
import { dashboard } from '../services/dashboard.service.js';

const router = Router();
router.get('/summary', (req,res,next) => {
  res.set('Cache-Control','no-store');
  next();
}, authenticate, async (req,res) => {
  const { from, to } = req.query;
  const valid = value => typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  if (Object.keys(req.query).some(k => !['from','to'].includes(k)) ||
      ((from !== undefined || to !== undefined) && (!valid(from) || !valid(to) || from > to))) {
    throw Object.assign(new Error('Invalid dashboard dates.'),{status:400});
  }
  res.json({ success:true, message:'Dashboard retrieved.', data:await dashboard(req.user,from,to) });
});
export default router;
