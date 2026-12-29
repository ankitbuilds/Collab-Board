
import dotenv from "dotenv";
dotenv.config();

import { createServer } from "http";
import mongoose from "mongoose";

import app from "./app";
import connectDB from "./config/db";
import { initializeSocket } from "./socket";

const PORT = process.env.PORT || 5000;

// Attach Socket.IO to the same HTTP server
initializeSocket(httpServer);

  res.status(dbConnected ? 200 : 503).json({
    status: dbConnected ? "ok" : "degraded",
    service: "CollabBoard API",
    database: dbConnected ? "connected" : "disconnected",
  });
});

const startServer = async (): Promise<void> => {
  try {
    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is missing from .env");
    }

    await connectDB();

    // Create HTTP server
    const httpServer = createServer(app);

    // Attach Socket.IO to the HTTP server
    initializeSocket(httpServer);

    // Start server
    httpServer.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      console.log("Socket.IO server is ready");
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
};

startServer();
