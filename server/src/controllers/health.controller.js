import { testDatabaseConnection } from '../config/db.js';

export const getHealth = async (req, res, next) => {
  try {
    const database = await testDatabaseConnection();

    return res.status(200).json({
      success: true,
      message: 'GridWatch API is running.',
      data: {
        api: 'healthy',
        database: 'connected',
        databaseTime: database.currentTime,
        environment: process.env.NODE_ENV || 'development',
      },
    });
  } catch (error) {
    next(error);
  }
};