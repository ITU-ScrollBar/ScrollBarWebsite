import express from 'express';
import customFormRoutes from './customFormRoutes';
import drinkRoutes from './drinkRoutes';
import feedbackRoutes from './feedbackRoutes';
import lendingRoutes from './lendingRoutes';

// Mounted on the shared `calendar` express function, so these live at /lending and /feedback
// alongside the existing /tickets routes. /drinks is the public drink builder,
// /customForms holds the board-built forms (public answering for external ones).
const formsRouter = express.Router();

formsRouter.use('/lending', lendingRoutes);
formsRouter.use('/feedback', feedbackRoutes);
formsRouter.use('/drinks', drinkRoutes);
formsRouter.use('/customForms', customFormRoutes);

export default formsRouter;
