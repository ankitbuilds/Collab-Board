
import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "../services/api";
import type { BoardResponse } from "../types/board";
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

export default function Whiteboard() {
    const { roomId } = useParams<{ roomId: string }>();
    const navigate = useNavigate();

    const socketRef = useRef<Socket | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const isDrawing = useRef(false);
    const currentStroke = useRef<StrokeData | null>(null);

    const [tool, setTool] = useState<Tool>("pen");
    const [color, setColor] = useState("#2563eb");
    const [brushSize, setBrushSize] = useState(4);

    const [board, setBoard] = useState<BoardResponse["board"]>();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    const [elements, setElements] = useState<SavedElement[]>([]);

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
                console.error(
                    "Socket connection error:",
                    error.message
                );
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

                const response = await api.get<BoardResponse>(
                    `/boards/${encodeURIComponent(roomId)}`
                );

                if (!cancelled) {
                    const loadedBoard = response.data.board;

                    if (!loadedBoard) {
                        setError("Board not found.");
                        return;
                    }

                    console.log("Board loaded:", loadedBoard);
                    console.log("Board room ID:", loadedBoard.roomId);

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

    // 3. Join the Socket.IO board room.

    useEffect(() => {
        const socket = socketRef.current;
        const currentRoomId = board?.roomId;

        if (!socket || !currentRoomId) {
            return;
        }

        // Receive drawings from other users.
        const handleNewDrawing = (element: SavedElement) => {
            console.log("New drawing received:", element);

            setElements((previousElements) => {
                const alreadyExists = previousElements.some(
                    (item) => String(item.id) === String(element.id)
                );

                if (alreadyExists) return previousElements;

                return [...previousElements, element];
            });
        };

        // Receive clear-board events from the backend.
        const handleBoardCleared = (payload: {
            roomId: string;
            deletedCount: number;
        }) => {
            console.log("BOARD CLEARED EVENT RECEIVED:", payload);

            if (payload.roomId !== currentRoomId) {
                return;
            }

            // Invalidate any older pending elements request.
            elementsLoadVersion.current += 1;

            setElements([]);

            console.log("Other user's canvas cleared successfully");
        };

        socket.on("new-drawing", handleNewDrawing);
        socket.on("board-cleared", handleBoardCleared);

        const joinBoard = () => {
            console.log("Joining board:", currentRoomId);

            socket.emit(
                "join-board",
                { roomId: currentRoomId },
                (response: JoinBoardResponse) => {
                    console.log("Join board response:", response);
                }
            );
        };

        socket.on("connect", joinBoard);

        if (socket.connected) {
            joinBoard();
        }

        return () => {
            socket.off("connect", joinBoard);
            socket.off("new-drawing", handleNewDrawing);
            socket.off("board-cleared", handleBoardCleared);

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

        // Assign a unique version to this request.
        const requestVersion = ++elementsLoadVersion.current;

        const loadElements = async () => {
            try {
                const response = await api.get<{
                    elements: SavedElement[];
                }>(
                    `/boards/${encodeURIComponent(board.roomId)}/elements`
                );

                // Ignore outdated responses.
                if (
                    !cancelled &&
                    requestVersion === elementsLoadVersion.current
                ) {
                    setElements(response.data.elements);
                    console.log("Saved drawings loaded:", response.data.elements);
                }
            } catch (error) {
                if (!cancelled) {
                    setError("Unable to load saved drawings.");
                }

                console.error("Load drawings error:", error);
            }
        };

        void loadElements();

        return () => {
            cancelled = true;
        };
    }, [board?.roomId]);



    // 5. Render saved drawings on the canvas.
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const context = canvas.getContext("2d");
        if (!context) return;

        context.clearRect(0, 0, canvas.width, canvas.height);

        elements.forEach((element) => {
            const { points, color, brushSize, tool } = element.data;

            if (!points || points.length === 0) return;

            context.beginPath();
            context.lineCap = "round";
            context.lineJoin = "round";

            context.strokeStyle = color;
            context.lineWidth =
                tool === "eraser" ? brushSize * 4 : brushSize;

            context.globalCompositeOperation =
                tool === "eraser"
                    ? "destination-out"
                    : "source-over";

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
        });

        context.globalCompositeOperation = "source-over";
    }, [elements]);

    // Convert pointer coordinates to canvas coordinates.
    const getCanvasPosition = (
        event: ReactPointerEvent<HTMLCanvasElement>
    ): Point => {
        const canvas = canvasRef.current!;

        const rect = canvas.getBoundingClientRect();

        return {
            x:
                (event.clientX - rect.left) *
                (canvas.width / rect.width),
            y:
                (event.clientY - rect.top) *
                (canvas.height / rect.height),
        };
    };

    // 6. Start drawing.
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

    // 7. Continue drawing.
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
    };

    // 8. Save drawing to the backend.
    const stopDrawing = async () => {
        if (!isDrawing.current) return;

        isDrawing.current = false;

        const stroke = currentStroke.current;
        currentStroke.current = null;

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

            // Get the element saved by the backend.
            const savedElement = response.data.element;

            // Update the current user's canvas.
            setElements((previous) => [
                ...previous,
                savedElement,
            ]);

            // Notify the backend about the new drawing.
            socketRef.current?.emit(
                "drawing-created",
                savedElement,
                (response: {
                    success: boolean;
                    message: string;
                }) => {
                    console.log("Broadcast acknowledgement:", response);
                }
            );

            console.log("Drawing saved and broadcast requested:", savedElement);
        } catch (error: unknown) {
            if (axios.isAxiosError(error)) {
                console.error("Save drawing failed:", {
                    status: error.response?.status,
                    response: error.response?.data,
                });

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

    // 9. Clear the visible canvas.
    const clearCanvas = async () => {
        if (!board?.roomId) {
            console.error("Board room ID is missing");
            return;
        }

        const confirmed = window.confirm(
            "Are you sure you want to clear all drawings from this board?"
        );

        if (!confirmed) return;

        try {
            const response = await api.delete(
                `/boards/${encodeURIComponent(board.roomId)}/elements`
            );

            // Clear the current user's React state.
            // Other users receive the board-cleared Socket.IO event.
            setElements([]);

            console.log("Board cleared successfully:", response.data);
        } catch (error: unknown) {
            if (axios.isAxiosError(error)) {
                console.error("Clear board failed:", {
                    status: error.response?.status,
                    response: error.response?.data,
                });

                setError(
                    error.response?.data?.message ||
                    "Unable to clear the board."
                );
            } else {
                console.error("Unexpected clear board error:", error);
                setError("Something went wrong while clearing the board.");
            }
        }
    };

    if (loading) {
        return <p>Loading board...</p>;
    }

    if (error || !board) {
        return (
            <main>
                <p role="alert">
                    {error || "Board not found"}
                </p>

                <button onClick={() => navigate("/dashboard")}>
                    Back to Dashboard
                </button>
            </main>
        );
    }

    return (
        <main className="whiteboard-container">
            <header>
                <h1>{board.name}</h1>

                <p>Room ID: {board.roomId}</p>

                <button onClick={() => navigate("/dashboard")}>
                    Back to Dashboard
                </button>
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

                <button type="button" onClick={clearCanvas}>
                    Clear canvas
                </button>
            </section>

            <canvas
                ref={canvasRef}
                width={1200}
                height={700}
                className="whiteboard-canvas"
                onPointerDown={startDrawing}
                onPointerMove={draw}
                onPointerUp={stopDrawing}
                onPointerCancel={stopDrawing}
                onLostPointerCapture={() => {
                    isDrawing.current = false;
                    currentStroke.current = null;
                }}
            />
        </main>
    );
}
