import rateLimit from "express-rate-limit";

/**
 * Applies baseline HTTP security response headers.
 */
export const securityHeaders = (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
};

/**
 * Baseline rate limit across all /api routes to protect against floods.
 * Auth and translation routes apply stricter route-level limiters on top.
 */
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 180,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { success: false, message: "Too many requests. Please try again shortly." },
});

/**
 * Returns a consistent JSON 404 for unmatched /api/* routes.
 */
export const apiNotFound = (_req, res) =>
  res.status(404).json({ success: false, message: "Not found" });

/**
 * Centralized Express error handler. Masks unexpected 500 messages from clients
 * while preserving explicit 4xx/502/503 status errors and duplicate conflict hints.
 */
export const errorHandler = (error, _req, res, _next) => {
  console.error(error);

  if (error?.name === "MulterError") {
    return res.status(400).json({
      success: false,
      message: error.code === "LIMIT_FILE_SIZE" ? "Uploaded file exceeds size limit." : error.message || "Invalid file upload.",
    });
  }

  if (error?.code === "23505") {
    const detail = `${error.message || ""} ${error.details || ""}`;
    const isProductConflict = /sku|product_id/i.test(detail);
    return res.status(409).json({
      success: false,
      message: isProductConflict ? "Duplicate SKU or Product ID" : "A conflicting record already exists.",
    });
  }

  const status = Number.isInteger(error?.status) && error.status >= 400 ? error.status : 500;
  const message = status === 500 ? "Something went wrong" : error?.message || "Something went wrong";

  return res.status(status).json({
    success: false,
    message,
  });
};
