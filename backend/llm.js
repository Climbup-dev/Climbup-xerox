const { GoogleGenerativeAI } = require('@google/generative-ai');

// Initialize Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });

/**
 * Parses user messages to extract print settings using Gemini
 * @param {string} userMessage - The text message sent by the user along with/after the PDF
 * @returns {Promise<Object>} - Parsed JSON object with copies, color, and status
 */
async function parsePrintIntent(userMessage) {
    if (!userMessage || userMessage.trim() === "") {
        return { copies: 1, color: false, status: "default" };
    }

    const prompt = `
    You are an AI assistant for an automated college printing kiosk.
    A user has sent a document to print along with a message.
    Extract the requested number of copies and whether they want it in color or black & white (B&W).
    
    Rules:
    - If color is mentioned (color, colourful, rangin), color = true.
    - If black & white is mentioned (bw, black and white, normal, plain), color = false.
    - If neither is mentioned, default color = false.
    - Extract the number of copies as an integer. Default is 1.
    
    User Message: "${userMessage}"
    
    Respond ONLY with a valid JSON object in this format:
    {"copies": number, "color": boolean, "status": "understood"}
    `;

    try {
        const result = await model.generateContent(prompt);
        const response = result.response.text();
        
        // Clean up markdown code blocks if any
        let cleanResponse = response.replace(/```json/g, "").replace(/```/g, "").trim();
        return JSON.parse(cleanResponse);
    } catch (error) {
        console.error("LLM parsing failed:", error);
        return { copies: 1, color: false, status: "error_fallback" };
    }
}

module.exports = { parsePrintIntent };
