const errorHandler = (error, req, res, next) => {
  console.error(error);

  const statusCode = error.statusCode || error.status || 500;

  res.status(statusCode).json({
    success: false,
    message:
      statusCode === 500
        ? 'Internal server error.'
        : error.message || 'Request failed.',
    data: null,
  });
};

export default errorHandler;