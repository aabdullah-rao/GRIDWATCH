import { Router } from 'express';
import { listAreas, getArea, createArea, updateArea } from '../controllers/service-area.controller.js';

const router = Router();

router.get('/', listAreas);
router.get('/:id', getArea);
router.post('/', createArea);
router.patch('/:id', updateArea);

export default router;
