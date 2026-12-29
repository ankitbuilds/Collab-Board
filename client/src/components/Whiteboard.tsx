import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "../services/api";
import type { BoardDetailResponse } from "../types/board";
import "./Whiteboard.css";
import axios from "axios";
import { createSocketConnection } from "../services/socket";
import type { Socket } from "socket.io-client";

type Tool = "pen" | "eraser";

type Point = {
    x: number;
    y: number;
};

type StrokeData = {
    points: Point[];
    color: string;
    brushSize: number;
    tool: Tool;
};

type SavedElement = {
    id: string;
    type: "line";
    data: StrokeData;
    createdBy: string;
};

type JoinBoardResponse = {
    success: boolean;
    message: string;
    roomId?: string;
};

type LiveStroke = {
    strokeId: string;
    data: StrokeData;
};

type DrawingStartPayload = {
    strokeId: string;
    point: Point;
    color: string;
    brushSize: number;
    tool: Tool;
};

type DrawingProgressPayload = {
    strokeId: string;
    point: Point;
};

type DrawingEndPayload = {
    strokeId: string;
};

type CollaboratorCursor = {
    userId: string;
    x: number;
    y: number;
};

export default function Whiteboard() {
    const { roomId } = useParams<{ roomId: string }>();
    const navigate = useNavigate();

    const socketRef = useRef<Socket | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const isDrawing = useRef(false);
    const currentStroke = useRef<StrokeData | null>(null);
    const currentStrokeId = useRef<string | null>(null);
    const lastProgressEmit = useRef(0);

    const [tool, setTool] = useState<Tool>("pen");
    const [color, setColor] = useState("#2563eb");
    const [brushSize, setBrushSize] = useState(4);

    const [board, setBoard] = useState<BoardDetailResponse["board"]>();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    const [elements, setElements] = useState<SavedElement[]>([]);
    const [liveStrokes, setLiveStrokes] = useState<LiveStroke[]>([]);
    const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
    const [cursors, setCursors] = useState<CollaboratorCursor[]>([]);

    const elementsLoadVersion = useRef(0);

    // 1. Initialize Socket.IO connection.
    useEffect(() => {
        let socket: Socket;

        try {
            socket = createSocketConnection();
            socketRef.current = socket;

            socket.on("connect", () => {
                console.log("Socket connected:", socket.id);
            });

            socket.on("connect_error", (error) => {
                console.error("Socket connection error:", error.message);
            });

            socket.on("disconnect", (reason) => {
                console.log("Socket disconnected:", reason);
            });

            socket.connect();
        } catch (error) {
            console.error("Unable to initialize socket:", error);
        }

        return () => {
            socketRef.current?.disconnect();
            socketRef.current = null;
        };
    }, []);

    // 2. Load board details.
    useEffect(() => {
        if (!roomId) {
            setError("Invalid board room ID");
            setLoading(false);
            return;
        }

        let cancelled = false;

        const loadBoard = async () => {
            try {
                setLoading(true);
                setError("");

                const response = await api.get<BoardDetailResponse>(
                    `/boards/${encodeURIComponent(roomId)}`
                );

                if (!cancelled) {
                    const loadedBoard = response.data.board;

                    if (!loadedBoard) {
                        setError("Board not found.");
                        return;
                    }

                    console.log("Board loaded:", loadedBoard);
                    setBoard(loadedBoard);
                }
            } catch (error) {
                if (!cancelled) {
                    setError("Unable to load board. Check your access.");
                }

                console.error("Load board error:", error);
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        void loadBoard();

        return () => {
            cancelled = true;
        };
    }, [roomId]);

    // 3. Join Socket.IO board room and listen for events.
    useEffect(() => {
        const socket = socketRef.current;
        const currentRoomId = board?.roomId;

        if (!socket || !currentRoomId) return;

        const handleNewDrawing = (element: SavedElement) => {
            console.log("New drawing received:", element);

            setElements((previous) => {
                if (previous.some((item) => item.id === element.id)) {
                    return previous;
                }

                return [...previous, element];
            });
        };

        const handleRemoteDrawingStart = (
            payload: DrawingStartPayload
        ) => {
            setLiveStrokes((previous) => {
                if (previous.some((stroke) => stroke.strokeId === payload.strokeId)) {
                    return previous;
                }

                return [
                    ...previous,
                    {
                        strokeId: payload.strokeId,
                        data: {
                            points: [payload.point],
                            color: payload.color,
                            brushSize: payload.brushSize,
                            tool: payload.tool,
                        },
                    },
                ];
            });
        };

        const handleRemoteDrawingProgress = (
            payload: DrawingProgressPayload
        ) => {
            setLiveStrokes((previous) =>
                previous.map((stroke) =>
                    stroke.strokeId === payload.strokeId
                        ? {
                            ...stroke,
                            data: {
                                ...stroke.data,
                                points: [
                                    ...stroke.data.points,
                                    payload.point,
                                ],
                            },
                        }
                        : stroke
                )
            );
        };

        const handleRemoteDrawingEnd = (
            payload: DrawingEndPayload
        ) => {
            setLiveStrokes((previous) =>
                previous.filter(
                    (stroke) => stroke.strokeId !== payload.strokeId
                )
            );
        };

        const handleBoardCleared = (payload: {
            roomId: string;
            deletedCount: number;
        }) => {
            if (payload.roomId !== currentRoomId) return;

            elementsLoadVersion.current += 1;

            setElements([]);
            setLiveStrokes([]);
            setCursors([]);

            console.log("Board cleared:", payload);
        };

        const handlePresenceUpdated = (userIds: string[]) => {
            setOnlineUsers(userIds);
            console.log("Online users:", userIds);
        };

        const handleRemoteCursorMoved = (payload: CollaboratorCursor) => {
            setCursors((previous) => {
                const existing = previous.some(
                    (cursor) => cursor.userId === payload.userId
                );

                if (existing) {
                    return previous.map((cursor) =>
                        cursor.userId === payload.userId
                            ? payload
                            : cursor
                    );
                }

                return [...previous, payload];
            });
        };

        const handleRemoteCursorLeft = (payload: { userId: string }) => {
            setCursors((previous) =>
                previous.filter(
                    (cursor) => cursor.userId !== payload.userId
                )
            );
        };

        const joinBoard = () => {
            socket.emit(
                "join-board",
                { roomId: currentRoomId },
                (response: JoinBoardResponse) => {
                    console.log("Join board response:", response);
                }
            );
        };

        socket.on("new-drawing", handleNewDrawing);
        socket.on("board-cleared", handleBoardCleared);
        socket.on("remote-drawing-start", handleRemoteDrawingStart);
        socket.on("remote-drawing-progress", handleRemoteDrawingProgress);
        socket.on("remote-drawing-end", handleRemoteDrawingEnd);
        socket.on("presence-updated", handlePresenceUpdated);
        socket.on("remote-cursor-moved", handleRemoteCursorMoved);
        socket.on("remote-cursor-left", handleRemoteCursorLeft);
        socket.on("connect", joinBoard);

        if (socket.connected) {
            joinBoard();
        }

        return () => {
            socket.off("connect", joinBoard);
            socket.off("new-drawing", handleNewDrawing);
            socket.off("board-cleared", handleBoardCleared);
            socket.off("remote-drawing-start", handleRemoteDrawingStart);
            socket.off("remote-drawing-progress", handleRemoteDrawingProgress);
            socket.off("remote-drawing-end", handleRemoteDrawingEnd);
            socket.off("presence-updated", handlePresenceUpdated);
            socket.off("remote-cursor-moved", handleRemoteCursorMoved);
            socket.off("remote-cursor-left", handleRemoteCursorLeft);

            if (socket.connected) {
                socket.emit("leave-board", {
                    roomId: currentRoomId,
                });
            }
        };
    }, [board?.roomId]);

    // 4. Load saved drawings.
    useEffect(() => {
        if (!board?.roomId) return;

        let cancelled = false;
        const requestVersion = ++elementsLoadVersion.current;

        // const loadElements = async () => {
        //     try {
        //         const response = await api.get<{
        //             elements: SavedElement[];
        //         }>(
        //             `/boards/${encodeURIComponent(board.roomId)}/elements`
        //         );

        //         if (
        //             !cancelled &&
        //             requestVersion === elementsLoadVersion.current
        //         ) {
        //             setElements(response.data.elements);
        //         }
        //         // } catch (error) {
        //         //     if (!cancelled) {
        //         //         setError("Unable to load saved drawings.");
        //         //     }

        //         //     console.error("Load drawings error:", error);
        //         // }
        //     } catch (error: unknown) {
        //         console.error("Load drawings error:", error);

        //         if (axios.isAxiosError(error)) {
        //             console.error("Status:", error.response?.status);
        //             console.error("Response:", error.response?.data);
        //             console.error("Request URL:", error.config?.url);
        //         }

        //         if (!cancelled) {
        //             setError("Unable to load saved drawings.");
        //         }
        //     }
        // };


        const loadElements = async () => {
            try {
                console.log("Loading saved drawings...");

                const response = await api.get<{
                    elements: SavedElement[];
                }>(
                    `/boards/${encodeURIComponent(board.roomId)}/elements`
                );

                console.log("Saved drawings response:", response.data);
                console.log("Number of drawings:", response.data.elements?.length);

                if (
                    !cancelled &&
                    requestVersion === elementsLoadVersion.current
                ) {
                    setElements(response.data.elements);
                    console.log("Saved drawings loaded successfully.");
                }
            } catch (error: unknown) {
                console.error("Load drawings error:", error);

                if (axios.isAxiosError(error)) {
                    console.error("API response:", error.response?.data);
                    console.error("API status:", error.response?.status);
                }
            }
        };

        void loadElements();

        return () => {
            cancelled = true;
        };
    }, [board?.roomId]);

    // 5. Render saved and temporary drawings.
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const context = canvas.getContext("2d");
        if (!context) return;

        context.clearRect(0, 0, canvas.width, canvas.height);

        const renderStroke = (data: StrokeData) => {
            const { points, color, brushSize, tool } = data;

            if (!points.length) return;

            context.beginPath();
            context.lineCap = "round";
            context.lineJoin = "round";
            context.strokeStyle = color;
            context.lineWidth =
                tool === "eraser" ? brushSize * 4 : brushSize;

            context.globalCompositeOperation =
                tool === "eraser" ? "destination-out" : "source-over";

            context.moveTo(points[0].x, points[0].y);

            points.slice(1).forEach((point) => {
                context.lineTo(point.x, point.y);
            });

            if (points.length === 1) {
                context.lineTo(
                    points[0].x + 0.1,
                    points[0].y + 0.1
                );
            }

            context.stroke();
        };

        elements.forEach((element) => renderStroke(element.data));
        liveStrokes.forEach((stroke) => renderStroke(stroke.data));

        context.globalCompositeOperation = "source-over";
    }, [elements, liveStrokes]);

    // 6. Convert pointer coordinates.
    const getCanvasPosition = (
        event: ReactPointerEvent<HTMLCanvasElement>
    ): Point => {
        const canvas = canvasRef.current!;
        const rect = canvas.getBoundingClientRect();

        return {
            x: (event.clientX - rect.left) * (canvas.width / rect.width),
            y: (event.clientY - rect.top) * (canvas.height / rect.height),
        };
    };

    // 7. Start drawing.
    const startDrawing = (
        event: ReactPointerEvent<HTMLCanvasElement>
    ) => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const context = canvas.getContext("2d");
        if (!context) return;

        isDrawing.current = true;
        canvas.setPointerCapture(event.pointerId);

        const { x, y } = getCanvasPosition(event);

        currentStroke.current = {
            points: [{ x, y }],
            color,
            brushSize,
            tool,
        };

        const strokeId = crypto.randomUUID();
        currentStrokeId.current = strokeId;
        lastProgressEmit.current = 0;

        socketRef.current?.emit("drawing-start", {
            strokeId,
            point: { x, y },
            color,
            brushSize,
            tool,
        });

        context.beginPath();
        context.moveTo(x, y);
        context.lineCap = "round";
        context.lineJoin = "round";
        context.globalCompositeOperation =
            tool === "eraser" ? "destination-out" : "source-over";
        context.strokeStyle = color;
        context.lineWidth =
            tool === "eraser" ? brushSize * 4 : brushSize;
        context.lineTo(x + 0.1, y + 0.1);
        context.stroke();
    };

    // 8. Continue drawing.
    const draw = (
        event: ReactPointerEvent<HTMLCanvasElement>
    ) => {
        if (!isDrawing.current || !currentStroke.current) return;

        const canvas = canvasRef.current;
        if (!canvas) return;

        const context = canvas.getContext("2d");
        if (!context) return;

        const { x, y } = getCanvasPosition(event);

        currentStroke.current.points.push({ x, y });

        context.lineTo(x, y);
        context.stroke();

        const now = Date.now();

        if (
            currentStrokeId.current &&
            now - lastProgressEmit.current >= 30
        ) {
            socketRef.current?.emit("drawing-progress", {
                strokeId: currentStrokeId.current,
                point: { x, y },
            });

            lastProgressEmit.current = now;
        }
    };

    // 9. Save drawing.
    const stopDrawing = async () => {
        if (!isDrawing.current) return;

        isDrawing.current = false;

        const stroke = currentStroke.current;
        currentStroke.current = null;

        const strokeId = currentStrokeId.current;
        currentStrokeId.current = null;

        if (strokeId) {
            socketRef.current?.emit("drawing-end", { strokeId });
        }

        if (!stroke || !board?.roomId) return;

        try {
            const response = await api.post<{
                element: SavedElement;
            }>(
                `/boards/${encodeURIComponent(board.roomId)}/elements`,
                {
                    type: "line",
                    data: stroke,
                }
            );

            const savedElement = response.data.element;

            setElements((previous) => [
                ...previous,
                savedElement,
            ]);

            socketRef.current?.emit(
                "drawing-created",
                savedElement,
                (result: {
                    success: boolean;
                    message: string;
                }) => {
                    console.log("Broadcast acknowledgement:", result);
                }
            );
        } catch (error: unknown) {
            if (axios.isAxiosError(error)) {
                console.error("Save drawing failed:", error.response?.data);

                setError(
                    error.response?.data?.message ||
                    "Drawing could not be saved."
                );
            } else {
                console.error("Unexpected drawing error:", error);
                setError("Something went wrong while saving.");
            }
        }
    };

    // 10. Clear canvas.
    const clearCanvas = async () => {
        if (!board?.roomId) return;

        const confirmed = window.confirm(
            "Are you sure you want to clear all drawings from this board?"
        );

        if (!confirmed) return;

        try {
            const response = await api.delete(
                `/boards/${encodeURIComponent(board.roomId)}/elements`
            );

            setElements([]);
            setLiveStrokes([]);

            console.log("Board cleared:", response.data);
        } catch (error: unknown) {
            if (axios.isAxiosError(error)) {
                setError(
                    error.response?.data?.message ||
                    "Unable to clear the board."
                );
            } else {
                setError("Something went wrong while clearing the board.");
            }
        }
    };

    // 11. Send cursor movement.
    const handleCursorMove = (
        event: ReactPointerEvent<HTMLCanvasElement>
    ) => {
        const point = getCanvasPosition(event);

        socketRef.current?.emit("cursor-move", point);
    };

    const handleCursorLeave = () => {
        socketRef.current?.emit("cursor-leave");
    };

    // Loading screen.
    if (loading) {
        return <p>Loading board...</p>;
    }

    // Error screen.
    if (error || !board) {
        return (
            <main className="whiteboard-container">
                <p role="alert">
                    {error || "Board not found"}
                </p>

                <button onClick={() => navigate("/dashboard")}>
                    Back to Dashboard
                </button>
            </main>
        );
    }

    // Main whiteboard.
    return (
        <main className="whiteboard-container">
            <header className="whiteboard-header">
                <div>
                    <h1>{board.name}</h1>
                    <p>Room ID: {board.roomId}</p>
                </div>

                <div>
                    <p>
                        Online collaborators: {onlineUsers.length}
                    </p>

                    <button
                        type="button"
                        onClick={() => navigate("/dashboard")}
                    >
                        Back to Dashboard
                    </button>
                </div>
            </header>

            <section className="whiteboard-toolbar">
                <button
                    type="button"
                    onClick={() => setTool("pen")}
                    aria-pressed={tool === "pen"}
                >
                    Pen
                </button>

                <button
                    type="button"
                    onClick={() => setTool("eraser")}
                    aria-pressed={tool === "eraser"}
                >
                    Eraser
                </button>

                <label>
                    Color

                    <input
                        type="color"
                        value={color}
                        onChange={(event) => setColor(event.target.value)}
                        disabled={tool === "eraser"}
                    />
                </label>

                <label>
                    Brush size: {brushSize}px

                    <input
                        type="range"
                        min="1"
                        max="20"
                        value={brushSize}
                        onChange={(event) =>
                            setBrushSize(Number(event.target.value))
                        }
                    />
                </label>

                <button
                    type="button"
                    onClick={clearCanvas}
                >
                    Clear canvas
                </button>
            </section>

            <div className="whiteboard-canvas-wrapper">
                <canvas
                    ref={canvasRef}
                    width={1200}
                    height={700}
                    className="whiteboard-canvas"
                    onPointerDown={startDrawing}
                    onPointerMove={(event) => {
                        draw(event);
                        handleCursorMove(event);
                    }}
                    onPointerUp={stopDrawing}
                    onPointerCancel={stopDrawing}
                    onPointerLeave={handleCursorLeave}
                    onLostPointerCapture={stopDrawing}
                />

                {cursors.map((cursor) => (
                    <div
                        key={cursor.userId}
                        className="collaborator-cursor"
                        style={{
                            left: `${(cursor.x / 1200) * 100}%`,
                            top: `${(cursor.y / 700) * 100}%`,
                        }}
                    >
                        <span>👆 {cursor.userId.slice(-6)}</span>
                    </div>
                ))}
            </div>
        </main>
    );
}
