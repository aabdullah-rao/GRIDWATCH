import dataSource from './data-source.js';

export const testDatabaseConnection = async () => {
  const [row] = await dataSource.query('SELECT NOW() AS current_time');

  return {
    connected: true,
    currentTime: row.current_time,
  };
};
