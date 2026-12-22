import express, { Router } from 'express';
import db from '../config/data-source.js';
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { isValidId } from '../utils/id.js';

const router = Router();
function fail(status = 400) {
  throw Object.assign(new Error('Notification request failed.'), { status });
}

router.use((req,res,next) => {
  res.set('Cache-Control','no-store');
  next();
},authenticate);

router.get('/unread-count', async (req,res) => {
  const [data] = await db.query(`SELECT count(*)::int AS unread_count FROM notifications
    WHERE recipient_user_id=$1 AND read_at IS NULL`,[req.user.user_id]);
  res.json({ success:true, message:'Unread count retrieved.', data });
});

router.get('/', async (req,res) => {
  const { status = 'all', page = '1' } = req.query;
  if (Object.keys(req.query).some(key => !['status','page'].includes(key)) ||
      !['all','read','unread'].includes(status) || typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page)) fail();
  const rows = await db.query(`SELECT notification_id,event_type,title,message,created_at,read_at,
    related_entity_type,related_entity_id FROM notifications WHERE recipient_user_id=$1
    AND ($2='all' OR (read_at IS NULL)=($2='unread'))
    ORDER BY notification_id DESC LIMIT 21 OFFSET $3`,[req.user.user_id,status,(Number(page)-1)*20]);
  res.json({ success:true, message:'Notifications retrieved.', data:rows.slice(0,20),
    meta:{ page:Number(page), hasMore:rows.length>20 } });
});

router.post(['/read-all','/:id/read'],trustedRequest,
  express.json({ limit:'1kb', verify(req,res,bytes) { if (!bytes.length) fail(); } }),
  async (req,res) => {
    const {id} = req.params;
    if (Object.keys(req.query).length || !req.body || Array.isArray(req.body) ||
        Object.keys(req.body).length || (id !== undefined && !isValidId(id))) fail();
    const uid = req.user.user_id;
    if (id !== undefined) {
      const [row] = await db.query(`WITH changed AS (UPDATE notifications SET read_at=coalesce(read_at,clock_timestamp())
        WHERE recipient_user_id=$1 AND notification_id=$2 RETURNING read_at) SELECT * FROM changed`,[uid,id]);
      if (!row) fail(404);
    } else {
      await db.query('UPDATE notifications SET read_at=statement_timestamp() WHERE recipient_user_id=$1 AND read_at IS NULL',[uid]);
    }
    res.json({ success:true, message:'Notifications marked as read.', data:null });
  });

export default router;
