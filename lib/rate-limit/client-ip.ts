export function getClientIP(request: Request): string {
    // Local Development & Test
    if (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") {
        return (
            request.headers.get("x-real-ip") ??
            request.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
            "127.0.0.1"
        );
    }

    // Production (Vercel)
    const ip = request.headers.get("x-real-ip");

    if (!ip) {
        throw new Error("Client IP is missing");
    }

    return ip;
}