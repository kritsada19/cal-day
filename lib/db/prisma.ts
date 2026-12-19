
import { PrismaClient } from "@/app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

// เก็บ Prisma Client และ Pool ไว้ใน globalThis
const globalForPrisma = globalThis as unknown as {
    prisma: PrismaClient | undefined;
    pool: Pool | undefined;
};

// Reuse Pool ใน Development
const pool =
    globalForPrisma.pool ??
    new Pool({
        connectionString: env.DATABASE_URL,
        max: 10
    });

// Reuse Prisma Client
const basePrisma =
    globalForPrisma.prisma ??
    new PrismaClient({
        adapter: new PrismaPg(pool),
    });

// บันทึก instance กลับลง globalThis ใน Development
if (process.env.NODE_ENV !== "production") {
    globalForPrisma.pool = pool;
    globalForPrisma.prisma = basePrisma;
}

// Query Logging: log เฉพาะ Query ที่ช้า
const prisma = basePrisma.$extends({
    query: {
        $allModels: {
            async $allOperations({ model, operation, args, query }) {
                const start = performance.now();

                try {
                    return await query(args);
                } finally {
                    const duration = performance.now() - start;

                    if (duration > 200) {
                        logger.warn(
                            {
                                model,
                                operation,
                                duration: Number(duration.toFixed(2)),
                            },
                            "Slow Database Query"
                        );
                    }
                }
            },
        },
    },
});

export default prisma;
