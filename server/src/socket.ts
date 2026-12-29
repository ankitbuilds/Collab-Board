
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

interface DrawingStartPayload {
    strokeId: string;
    point: {
        x: number;
        y: number;
    };
    color: string;
    brushSize: number;
    tool: "pen"
    | "eraser";
}

interface DrawingProgressPayload {
    strokeId: string;
    point: {
        x: number;
        y: number;
    };
}

interface DrawingEndPayload {
    strokeId: string;
}

interface CursorMovePayload {
    x: number;
    y: number;
}


const getRoomName = (roomId: string): string => {
    return `board:${roomId}`;
};

const isValidPoint = (point: unknown): boolean => {
    if (!point || typeof point !== "object") {
        return false;
    }

    const value = point as { x?: unknown; y?: unknown };

    return (
        typeof value.x === "number" &&
        Number.isFinite(value.x) &&
        typeof value.y === "number" &&
        Number.isFinite(value.y)
    );
};

const isValidStrokeId = (strokeId: unknown): strokeId is string => {
    return (
        typeof strokeId === "string" &&
        strokeId.length > 0 &&
        strokeId.length <= 100
    )
}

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

    // Send the unique list of connected users in a board room to everyone in that room.
    const broadcastPresence = async (roomId: string): Promise<void> => {
        if (!io) return;

        const roomName = getRoomName(roomId);
        const roomSockets = await io.in(roomName).fetchSockets();
        const userIds = Array.from(
            new Set(
                roomSockets
                    .map((roomSocket) => (roomSocket.data as AuthenticatedSocketData).userId)
                    .filter((userId): userId is string => Boolean(userId))
            )
        );

        io.to(roomName).emit("presence-updated", userIds);
    };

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

                    // Leave the previous room, if any, and refresh its participant list.
                    if (socketData.boardRoom) {
                        const previousRoomId = socketData.boardRoom;
                        await socket.leave(getRoomName(previousRoomId));
                        socketData.boardRoom = undefined;
                        await broadcastPresence(previousRoomId);
                    }

                    // Join the authorized room.
                    await socket.join(getRoomName(roomId));
                    socketData.boardRoom = roomId;
                    await broadcastPresence(roomId);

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
                    await broadcastPresence(roomId);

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
            const disconnectedRoomId = socketData.boardRoom;
            socketData.boardRoom = undefined;

            console.log(
                "Socket disconnected:",
                socket.id,
                "Reason:",
                reason
            );

            // Socket.IO removes the disconnected socket from its rooms before this event.
            if (disconnectedRoomId) {
                void broadcastPresence(disconnectedRoomId).catch((error) => {
                    console.error("Presence update after disconnect failed:", error);
                });
            }
        });

        // Broadcast this user's cursor position to the other users in the same board.
        socket.on("cursor-move", (payload: CursorMovePayload) => {
            const roomId = socketData.boardRoom;
            if (!roomId || !socketData.userId) return;

            if (
                !payload ||
                typeof payload.x !== "number" ||
                !Number.isFinite(payload.x) ||
                typeof payload.y !== "number" ||
                !Number.isFinite(payload.y) ||
                payload.x < 0 ||
                payload.x > 1200 ||
                payload.y < 0 ||
                payload.y > 700
            ) {
                return;
            }

            socket.to(getRoomName(roomId)).emit("remote-cursor-moved", {
                userId: socketData.userId,
                x: payload.x,
                y: payload.y,
            });
        });

        socket.on("cursor-leave", () => {
            const roomId = socketData.boardRoom;

            if (!roomId || !socketData.userId) return;

            socket.to(getRoomName(roomId)).emit("remote-cursor-left", {
                userId: socketData.userId,
            });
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

        socket.on("drawing-start",
            (payload: DrawingStartPayload) => {
                try {
                    const roomId = socketData.boardRoom;
                    if (!roomId) return;

                    if (
                        !isValidStrokeId(payload?.strokeId) ||
                        !isValidPoint(payload?.point) ||
                        typeof payload.color !== "string" ||
                        !/^#[0-9a-fA-F]{6}$/.test(payload.color) ||
                        typeof payload.brushSize !== "number" ||
                        !Number.isFinite(payload.brushSize) ||
                        payload.brushSize < 1 ||
                        payload.brushSize > 20 ||
                        !["pen", "eraser"].includes(payload.tool)
                    ) {
                        return;
                    }
                    socket.to(getRoomName(roomId)).emit(
                        "remote-drawing-start",
                        payload
                    );
                } catch (error) {
                    console.error("Drawing start error:", error);
                }


            }
        );

        socket.on(
            "drawing-progress",
            (payload: DrawingProgressPayload) => {
                try {
                    const roomId = socketData.boardRoom;
                    if (!roomId) return;

                    if (
                        !isValidStrokeId(payload?.strokeId) ||
                        !isValidPoint(payload?.point)
                    ) {
                        return;
                    }

                    socket.to(getRoomName(roomId)).emit(
                        "remote-drawing-progress",
                        payload
                    );
                } catch (error) {
                    console.error("Drawing progress error:", error);
                }
            }
        );
        socket.on(
            "drawing-end",
            (payload: DrawingEndPayload) => {
                try {
                    const roomId = socketData.boardRoom;
                    if (!roomId) return;

                    if (!isValidStrokeId(payload?.strokeId)) {
                        return;
                    }

                    socket.to(getRoomName(roomId)).emit(
                        "remote-drawing-end",
                        payload
                    );
                }
                catch (error) {
                    console.error("Drawing end error:", error);
                }
            }

        )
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
