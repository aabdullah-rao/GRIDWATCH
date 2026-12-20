const errorHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.statusCode ?? error.status;
  const clientError = Number.isInteger(status) && status >= 400 && status < 500;
  // Parser errors can include raw request bodies and ORM errors can include parameters.
  if (!clientError) console.error('Unexpected API request failure.');
  res.status(clientError ? status : 500).json({
    success: false,
    message: clientError ? 'Invalid request.' : 'Internal server error.',
    data: null,
  });
};

export default errorHandler;
