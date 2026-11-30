const {
  ScreeningIdentityError,
  resolveCinemaAndRoom
} = require('../services/screeningIdentityService');

function isPlainObject(value) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return (
    prototype === Object.prototype ||
    prototype === null
  );
}

async function requireScreeningIdentity(req, res, next) {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_REQUEST_BODY',
      message: 'Request body must be an object.'
    });
  }

  try {
    const identity = await resolveCinemaAndRoom({
      cinemaId: req.body.cinemaId,
      roomId: req.body.roomId
    });

    req.screeningIdentity = Object.freeze({
      cinemaId: identity.cinemaId.toHexString(),
      roomId: identity.roomId.toHexString(),
      cinemaName: identity.cinemaName,
      cinemaAddress: identity.cinemaAddress,
      roomCode: identity.roomCode,
      roomName: identity.roomName
    });

  } catch (error) {
    if (error instanceof ScreeningIdentityError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message
      });
    }

    console.error(
      '[ScreeningIdentity] Unexpected lookup failure:',
      error?.name || 'UnknownError'
    );

    return res.status(500).json({
      success: false,
      code: 'SCREENING_IDENTITY_ERROR',
      message: 'Unable to verify screening identity.'
    });
  }

  return next();
}

module.exports = {
  requireScreeningIdentity
};