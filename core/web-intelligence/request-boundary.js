"use strict";

function isWebIntelligencePath(pathname) {
  return pathname === "/api/web-intelligence" ||
    pathname.startsWith("/api/web-intelligence/") ||
    pathname === "/api/v1/web-intelligence" ||
    pathname.startsWith("/api/v1/web-intelligence/");
}

function createJsonBodyParser(express, { generalLimit = "16mb", webIntelligenceLimit = "32kb" } = {}) {
  if (!express || typeof express.json !== "function") {
    throw new TypeError("An Express-compatible JSON parser factory is required");
  }
  return (req, res, next) => {
    const parser = express.json({
      limit: isWebIntelligencePath(req.path) ? webIntelligenceLimit : generalLimit,
      verify: (request, _response, buffer) => { request.rawBody = buffer; }
    });
    return parser(req, res, next);
  };
}

function createJsonBodyErrorHandler(errorBody) {
  if (typeof errorBody !== "function") throw new TypeError("errorBody must be a function");
  return (error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (isWebIntelligencePath(req.path)) {
      const tooLarge = error && (error.type === "entity.too.large" || error.status === 413);
      return res.status(tooLarge ? 413 : 400).json(errorBody(
        tooLarge ? "REQUEST_TOO_LARGE" : "INVALID_JSON",
        tooLarge ? "Web Intelligence request body exceeds 32 KiB" : "Request body is not valid JSON",
        req.requestId
      ));
    }
    return res.status(error.status && error.status >= 400 && error.status < 500 ? error.status : 400)
      .json(errorBody("INVALID_REQUEST_BODY", "Request body is invalid", req.requestId));
  };
}

module.exports = { isWebIntelligencePath, createJsonBodyParser, createJsonBodyErrorHandler };
