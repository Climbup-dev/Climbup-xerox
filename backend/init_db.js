const db = require('./db');

async function initDB() {
    console.log("Initializing database...");
    
    const createOrdersTable = `
        CREATE TABLE IF NOT EXISTS orders (
            order_id VARCHAR(50) PRIMARY KEY,
            phone VARCHAR(20) NOT NULL,
            document_id VARCHAR(255) NOT NULL,
            copies INTEGER DEFAULT 1,
            color BOOLEAN DEFAULT false,
            cost INTEGER NOT NULL,
            pickup_code VARCHAR(10) NOT NULL,
            status VARCHAR(50) DEFAULT 'PENDING_PAYMENT',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `;
    
    try {
        await db.query(createOrdersTable);
        console.log("✅ 'orders' table created or already exists.");
    } catch (err) {
        console.error("❌ Error creating table:", err);
    } finally {
        process.exit();
    }
}

initDB();
