require('dotenv').config();
const express = require('express');
const axios = require('axios');
const db = require('./db');
const { parsePrintIntent } = require('./llm');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const { META_VERIFY_TOKEN, META_ACCESS_TOKEN, META_PHONE_ID } = process.env;

// Root endpoint
app.get('/', (req, res) => {
    res.send('Automated Print Kiosk Backend is running with Supabase.');
});

// ==========================================
// WHATSAPP WEBHOOK SETUP
// ==========================================

// Webhook Verification (required by Meta)
app.get('/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode && token) {
        if (mode === 'subscribe' && token === META_VERIFY_TOKEN) {
            console.log('WEBHOOK_VERIFIED');
            res.status(200).send(challenge);
        } else {
            res.sendStatus(403);
        }
    } else {
        res.sendStatus(400);
    }
});

// Receive messages from WhatsApp
app.post('/webhook', async (req, res) => {
    const body = req.body;

    if (body.object) {
        if (
            body.entry &&
            body.entry[0].changes &&
            body.entry[0].changes[0] &&
            body.entry[0].changes[0].value.messages &&
            body.entry[0].changes[0].value.messages[0]
        ) {
            const message = body.entry[0].changes[0].value.messages[0];
            const from = message.from; // Sender's phone number
            
            console.log("Received message from:", from, "Type:", message.type);

            try {
                if (message.type === 'document') {
                    // Document received
                    const documentId = message.document.id;
                    const caption = message.document.caption || "";
                    
                    // Acknowledge receipt
                    await sendWhatsAppMessage(from, "Document received. Analyzing with AI...");
                    
                    // 1. Analyze intent using LLM
                    const intent = await parsePrintIntent(caption);
                    console.log("Parsed Intent:", intent);

                    // 2. Mock calculating cost (e.g. Rs 2 per B&W, Rs 10 per Color)
                    const costPerPage = intent.color ? 10 : 2;
                    const assumedPages = 5; 
                    const totalCost = costPerPage * assumedPages * intent.copies;
                    
                    // 3. Create an order in Supabase
                    const orderId = `ORD-${Date.now()}`;
                    const pickupCode = Math.floor(1000 + Math.random() * 9000).toString(); // 4 digit code
                    
                    await db.query(
                        `INSERT INTO orders (order_id, phone, document_id, copies, color, cost, pickup_code, status) 
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                        [orderId, from, documentId, intent.copies, intent.color, totalCost, pickupCode, 'PENDING_PAYMENT']
                    );

                    // 4. Send payment link and summary
                    const reply = `*Print Summary*\nCopies: ${intent.copies}\nType: ${intent.color ? 'Color' : 'Black & White'}\nTotal Amount: ₹${totalCost}\n\nPlease pay using this link to generate your pickup code:\nhttps://example.com/pay/${orderId}`;
                    
                    await sendWhatsAppMessage(from, reply);

                    // --- MOCK AUTO-PAYMENT FOR DEMO ---
                    setTimeout(async () => {
                        await markOrderAsPaid(orderId);
                    }, 10000);

                } else if (message.type === 'text') {
                    // Basic text response
                    await sendWhatsAppMessage(from, "Hello! Please send a PDF document to print. You can add a caption like '2 copies black and white' to set print options.");
                }
            } catch (error) {
                console.error("Error processing message:", error);
                await sendWhatsAppMessage(from, "Sorry, there was an error processing your request.");
            }
        }
        res.sendStatus(200);
    } else {
        res.sendStatus(404);
    }
});

// Helper to send WhatsApp messages
async function sendWhatsAppMessage(to, text) {
    if (!META_ACCESS_TOKEN || !META_PHONE_ID) {
        console.log(`[MOCK SEND] To: ${to} | Msg: ${text}`);
        return;
    }

    try {
        await axios.post(
            `https://graph.facebook.com/v19.0/${META_PHONE_ID}/messages`,
            {
                messaging_product: "whatsapp",
                to: to,
                type: "text",
                text: { body: text }
            },
            {
                headers: {
                    'Authorization': `Bearer ${META_ACCESS_TOKEN}`,
                    'Content-Type': 'application/json'
                }
            }
        );
    } catch (error) {
        console.error("Failed to send WhatsApp message:", error?.response?.data || error.message);
    }
}

// Helper to simulate payment success
async function markOrderAsPaid(orderId) {
    try {
        // Fetch order to get the phone and pickup code
        const result = await db.query('SELECT phone, pickup_code FROM orders WHERE order_id = $1 AND status = $2', [orderId, 'PENDING_PAYMENT']);
        
        if (result.rows.length > 0) {
            const order = result.rows[0];
            
            // Update status to PAID
            await db.query('UPDATE orders SET status = $1 WHERE order_id = $2', ['PAID', orderId]);

            // Notify user
            const msg = `✅ Payment Successful!\n\nYour Pickup Code is: *${order.pickup_code}*\n\nEnter this code at the Print Kiosk to collect your print.`;
            await sendWhatsAppMessage(order.phone, msg);
        }
    } catch (error) {
        console.error("Error marking order as paid:", error);
    }
}


// ==========================================
// KIOSK API (Used by Raspberry Pi / PC)
// ==========================================

// Endpoint for Kiosk to check pending jobs and verify OTP
app.post('/api/kiosk/verify', async (req, res) => {
    const { pickupCode } = req.body;

    if (!pickupCode) {
        return res.status(400).json({ error: "pickupCode is required" });
    }

    try {
        // Check for any PAID job with this pickup code
        const result = await db.query(
            'SELECT order_id, document_id, copies, color FROM orders WHERE pickup_code = $1 AND status = $2 LIMIT 1', 
            [pickupCode, 'PAID']
        );

        if (result.rows.length > 0) {
            const job = result.rows[0];
            
            // Update status to PRINTING
            await db.query('UPDATE orders SET status = $1 WHERE order_id = $2', ['PRINTING', job.order_id]);

            res.json({
                success: true,
                job: {
                    orderId: job.order_id,
                    documentId: job.document_id,
                    copies: job.copies,
                    color: job.color
                }
            });
        } else {
            res.status(404).json({ success: false, error: "Invalid or expired Pickup Code" });
        }
    } catch (error) {
        console.error("Error verifying kiosk code:", error);
        res.status(500).json({ success: false, error: "Internal Server Error" });
    }
});

// Endpoint for Kiosk to report job completion
app.post('/api/kiosk/complete', async (req, res) => {
    const { orderId } = req.body;
    
    try {
        const result = await db.query('UPDATE orders SET status = $1 WHERE order_id = $2 RETURNING phone', ['COMPLETED', orderId]);
        
        if (result.rows.length > 0) {
            const phone = result.rows[0].phone;
            // Notify user
            await sendWhatsAppMessage(phone, "🖨️ Your print job has been completed successfully! Thank you for using Automated Print Kiosk.");
            res.json({ success: true });
        } else {
            res.status(404).json({ success: false, error: "Order not found" });
        }
    } catch (error) {
        console.error("Error completing job:", error);
        res.status(500).json({ success: false, error: "Internal Server Error" });
    }
});

app.listen(PORT, () => {
    console.log(`Server is listening on port ${PORT}`);
});
