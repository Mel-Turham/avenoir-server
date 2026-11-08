import { Router } from "express";
import {
  getDatabaseHealth,
  getHealth,
} from "@/modules/health/health.controller";

const router = Router();

router.get("/", getHealth);
router.get("/db", getDatabaseHealth);

export default router;
