
import { Server } from "socket.io";
import type { Server as HttpServer } from "http";
import jwt, { JwtPayload } from "jsonwebtoken";
import Board from "./models/Board";

let io: Server | null = null;

interface AuthenticatedSocketData {
  userId?: string;
  boardRoom?: string;
}

interface BoardRoomPayload {
  roomId?: string;
}

interface BoardRoomResponse {
  success: boolean;
  message: string;
  roomId?: string;
}

const getRoomName = (roomId: string): string => {
  return `board:${roomId}`;
};

export const initializeSocket = (httpServer: HttpServer): Server => {
  const allowedOrigins = (
    process.env.CLIENT_URL ||
    "http://localhost:5173,https://collab-board-gold.vercel.app"
  )
    .split(",")
    .map((url) => url.trim().replace(/\/$/, ""))
    .filter(Boolean);

  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) {
          callback(null, true);
          return;
        }

        const normalizedOrigin = origin.replace(/\/$/, "");

        const isLocalhost =
          normalizedOrigin.startsWith("http://localhost:") ||
          normalizedOrigin.startsWith("http://127.0.0.1:") ||
          normalizedOrigin.startsWith("http://[::1]:");

        if (allowedOrigins.includes(normalizedOrigin) || isLocalhost) {
          callback(null, true);
          return;
        }

        callback(new Error("Not allowed by Socket.IO CORS"));
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
  });

  // Authenticate every Socket.IO connection using JWT.
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const secret = process.env.JWT_SECRET;

      if (!secret) {
        return next(new Error("Authentication configuration error"));
      }

      if (typeof token !== "string" || !token.trim()) {
        return next(new Error("Authentication required"));
      }

      const jwtToken = token.startsWith("Bearer ")
        ? token.slice(7)
        : token;

      const decoded = jwt.verify(jwtToken, secret);

      if (
        typeof decoded === "string" ||
        typeof (decoded as JwtPayload).userId !== "string"
      ) {
        return next(new Error("Invalid token"));
      }

      const userId = (decoded as JwtPayload).userId;

      (socket.data as AuthenticatedSocketData).userId = userId;

      next();
    } catch (error) {
      console.error("Socket authentication failed:", error);
      next(new Error("Invalid or expired token"));
    }
  });

  io.on("connection", (socket) => {
    const socketData = socket.data as AuthenticatedSocketData;

    console.log(
      "Socket connected:",
      socket.id,
      "User:",
      socketData.userId
    );

    // JOIN BOARD ROOM
    socket.on(
      "join-board",
      async (
        payload: BoardRoomPayload,
        acknowledge?: (response: BoardRoomResponse) => void
      ) => {
        const reply = (response: BoardRoomResponse) => {
          if (typeof acknowledge === "function") {
            acknowledge(response);
          }
        };

        try {
          console.log("JOIN BOARD EVENT RECEIVED:", payload);

          const userId = socketData.userId;
          const roomId =
            typeof payload?.roomId === "string"
              ? payload.roomId.trim()
              : "";

          if (!userId) {
            reply({
              success: false,
              message: "Authentication required",
            });
            return;
          }

          if (!roomId) {
            reply({
              success: false,
              message: "Board room ID is required",
            });
            return;
          }

          // Find the board.
          const board = await Board.findOne({ roomId });

          if (!board) {
            console.log("Board not found:", roomId);

            reply({
              success: false,
              message: "Board not found",
            });
            return;
          }

          // Check board permissions.
          const isOwner = String(board.owner) === userId;

          const isParticipant = board.participants.some(
            (participantId) => String(participantId) === userId
          );

          if (!isOwner && !isParticipant) {
            console.log(
              "Board access denied:",
              userId,
              roomId
            );

            reply({
              success: false,
              message: "You do not have access to this board",
            });
            return;
          }

          // Leave the previous room, if any.
          if (socketData.boardRoom) {
            await socket.leave(
              getRoomName(socketData.boardRoom)
            );
          }

          // Join the authorized room.
          await socket.join(getRoomName(roomId));

          socketData.boardRoom = roomId;

          console.log("ROOM JOIN VERIFIED:", {
            socketId: socket.id,
            userId,
            roomId,
            rooms: [...socket.rooms],
          });

          console.log(
            `User ${userId} joined board room ${roomId}`
          );

          reply({
            success: true,
            message: "Successfully joined board room",
            roomId,
          });
        } catch (error) {
          console.error("Join board room error:", error);

          reply({
            success: false,
            message: "Failed to join board room",
          });
        }
      }
    );

    // LEAVE BOARD ROOM
    socket.on(
      "leave-board",
      async (
        payload: BoardRoomPayload,
        acknowledge?: (response: BoardRoomResponse) => void
      ) => {
        const reply = (response: BoardRoomResponse) => {
          if (typeof acknowledge === "function") {
            acknowledge(response);
          }
        };

        try {
          const roomId =
            typeof payload?.roomId === "string"
              ? payload.roomId.trim()
              : "";

          if (!roomId) {
            reply({
              success: false,
              message: "Board room ID is required",
            });
            return;
          }

          if (socketData.boardRoom !== roomId) {
            reply({
              success: false,
              message: "You are not in this board room",
            });
            return;
          }

          await socket.leave(getRoomName(roomId));

          socketData.boardRoom = undefined;

          console.log(
            `User ${socketData.userId} left board room ${roomId}`
          );

          reply({
            success: true,
            message: "Successfully left board room",
            roomId,
          });
        } catch (error) {
          console.error("Leave board room error:", error);

          reply({
            success: false,
            message: "Failed to leave board room",
          });
        }
      }
    );

    socket.on("disconnect", (reason) => {
      console.log(
        "Socket disconnected:",
        socket.id,
        "Reason:",
        reason
      );
    });

    socket.on(
      "drawing-created",
      (
        element: unknown,
        acknowledge?: (response: {
          success: boolean;
          message: string;
        }) => void
      ) => {
        try {
          const roomId = socketData.boardRoom;

          console.log("DRAWING EVENT RECEIVED:", {
            socketId: socket.id,
            userId: socketData.userId,
            roomId,
          });

          if (!roomId) {
            acknowledge?.({
              success: false,
              message: "User has not joined a board room",
            });
            return;
          }

          // Broadcast to other users in this board room.
          socket.to(getRoomName(roomId)).emit(
            "new-drawing",
            element
          );

          console.log("DRAWING BROADCAST SUCCESS:", roomId);

          acknowledge?.({
            success: true,
            message: "Drawing broadcast successfully",
          });
        } catch (error) {
          console.error("DRAWING BROADCAST ERROR:", error);

          acknowledge?.({
            success: false,
            message: "Drawing broadcast failed",
          });
        }
      }
    );
  });

  console.log("Socket.IO initialized");

  return io;
};

export const getIO = (): Server => {
  if (!io) {
    throw new Error("Socket.IO has not been initialized");
  }

  return io;
};
