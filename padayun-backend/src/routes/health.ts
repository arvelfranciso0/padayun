import {Router} from "express";

const router = Router();

router.get("/health", (_req, res) => {
console.log("Health check endpoint called. Test Live 5");
  res.status(200).json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

export default router;