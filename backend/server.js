require('dotenv').config();
const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { parsePrintIntent } = require('./llm');

const app = express();
app.use(express.json());

// In-memory data store for MVP
// Structure: { orderId: { status, copies, color, documentUrl, pickupCode, createdAt } }
const orders = {};
const pendingPrintJobs = [];

const PORT = process.env.PORT || 3000;
const { META_VERIFY_TOKEN, META_ACCESS_TOKEN, META_PHONE_ID } = process.env;

// Root endpoint
app.get('/', (req, res) => {
    res.send('Automated Print Kiosk Backend is running.');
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
                    // For MVP, assume a 5 page PDF if we don't fetch and parse it immediately
                    // In a full app, we would download the PDF and count pages here
                    const assumedPages = 5; 
                    const totalCost = costPerPage * assumedPages * intent.copies;
                    
                    // 3. Create an order
                    const orderId = `ORD-${Date.now()}`;
                    const pickupCode = Math.floor(1000 + Math.random() * 9000).toString(); // 4 digit code
                    
                    orders[orderId] = {
                        status: 'PENDING_PAYMENT',
                        copies: intent.copies,
                        color: intent.color,
                        documentId: documentId,
                        pickupCode: pickupCode,
                        cost: totalCost,
                        phone: from,
                        createdAt: new Date()
                    };

                    // 4. Send payment link and summary
                    const reply = `*Print Summary*\nCopies: ${intent.copies}\nType: ${intent.color ? 'Color' : 'Black & White'}\nTotal Amount: ₹${totalCost}\n\nPlease pay using this link to generate your pickup code:\nhttps://example.com/pay/${orderId}`;
                    
                    await sendWhatsAppMessage(from, reply);

                    // --- MOCK AUTO-PAYMENT FOR DEMO ---
                    // Since we don't have a real payment gateway hooked up for MVP, 
                    // we'll automatically mark it as paid after 10 seconds for demo purposes.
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
    const order = orders[orderId];
    if (order && order.status === 'PENDING_PAYMENT') {
        order.status = 'PAID';
        
        // Push to pending jobs for kiosk to pick up
        pendingPrintJobs.push(orderId);

        // Notify user
        const msg = `✅ Payment Successful!\n\nYour Pickup Code is: *${order.pickupCode}*\n\nEnter this code at the Print Kiosk to collect your print.`;
        await sendWhatsAppMessage(order.phone, msg);
    }
}


// ==========================================
// KIOSK API (Used by Raspberry Pi / PC)
// ==========================================

// Endpoint for Kiosk to check pending jobs and verify OTP
app.post('/api/kiosk/verify', (req, res) => {
    const { pickupCode } = req.body;

    if (!pickupCode) {
        return res.status(400).json({ error: "pickupCode is required" });
    }

    // Find if any pending job has this code
    const jobIndex = pendingPrintJobs.findIndex(id => orders[id] && orders[id].pickupCode === pickupCode);

    if (jobIndex !== -1) {
        const orderId = pendingPrintJobs[jobIndex];
        const order = orders[orderId];
        
        // Remove from pending jobs
        pendingPrintJobs.splice(jobIndex, 1);
        order.status = 'PRINTING';

        // Return the job details (In a real app, we would provide a secure download URL)
        // For MVP, we pass the Meta Document ID. The kiosk will need to download it.
        res.json({
            success: true,
            job: {
                orderId: orderId,
                documentId: order.documentId,
                copies: order.copies,
                color: order.color
            }
        });
    } else {
        res.status(404).json({ success: false, error: "Invalid or expired Pickup Code" });
    }
});

// Endpoint for Kiosk to report job completion
app.post('/api/kiosk/complete', async (req, res) => {
    const { orderId } = req.body;
    
    if (orders[orderId]) {
        orders[orderId].status = 'COMPLETED';
        
        // Notify user
        await sendWhatsAppMessage(orders[orderId].phone, "🖨️ Your print job has been completed successfully! Thank you for using Automated Print Kiosk.");
        
        res.json({ success: true });
    } else {
        res.status(404).json({ success: false, error: "Order not found" });
    }
});


app.listen(PORT, () => {
    console.log(`Server is listening on port ${PORT}`);
});
