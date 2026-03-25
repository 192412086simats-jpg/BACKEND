import express from "express";
import mqtt from "mqtt";
import cors from "cors";
import dotenv from "dotenv";
import twilio from "twilio";

dotenv.config();

const app = express();
app.use(cors());

// -------- STORE DATA --------
let latestData = {
  moisture: 0,
  temperature: 0,
  humidity: 0,
  distance: 0,
  pump: 0,
  buzzer: 0,
};

// -------- TWILIO --------
const twilioClient = process.env.TWILIO_SID
  ? twilio(process.env.TWILIO_SID, process.env.TWILIO_AUTH)
  : null;

// 👉 multiple numbers support (comma separated in env)
const ALERT_NUMBERS = process.env.ALERT_NUMBERS
  ? process.env.ALERT_NUMBERS.split(",")
  : [];

async function sendSMS(message) {
  try {
    if (!twilioClient) {
      console.log("⚠️ Twilio not configured");
      return;
    }

    for (const num of ALERT_NUMBERS) {
      await twilioClient.messages.create({
        body: message,
        from: process.env.TWILIO_PHONE,
        to: num.trim(),
      });
    }

    console.log("📩 SMS:", message);
  } catch (err) {
    console.log("❌ SMS Error:", err.message);
  }
}

// -------- STATE MEMORY --------
let lastState = {
  pump: null,
  animal: null,
  online: true,
};

// -------- OFFLINE DETECTION --------
let lastDataTime = Date.now();

// -------- MQTT CONNECT --------
const client = mqtt.connect(
  process.env.MQTT_URL || "mqtts://l2211724.ala.asia-southeast1.emqxsl.com:8883",
  {
    username: process.env.MQTT_USER || "esp8266",
    password: process.env.MQTT_PASS || "Esp8266@123",
  }
);

client.on("connect", () => {
  console.log("✅ MQTT Connected");
  client.subscribe("smart/agriculture");
});

client.on("error", (err) => {
  console.log("❌ MQTT Error:", err.message);
});

// -------- MESSAGE --------
client.on("message", async (topic, message) => {
  try {
    const data = JSON.parse(message.toString());
    latestData = data;

    lastDataTime = Date.now();
    lastState.online = true;

    const moisture = data.moisture;
    const temp = data.temperature;
    const hum = data.humidity;
    const distance = data.distance;
    const pump = data.pump;

    const animalNow = distance > 0 && distance <= 50;

    // -------- PUMP LOGIC --------
    if (lastState.pump !== pump) {
      lastState.pump = pump;

      if (pump === 1) {
        await sendSMS(
          `🚿 Pump STARTED (Low Moisture)\nMoisture: ${moisture}%\nTemp: ${temp}°C\nHumidity: ${hum}%`
        );
      } else {
        await sendSMS(
          `🛑 Pump STOPPED (Moisture OK)\nMoisture: ${moisture}%\nTemp: ${temp}°C\nHumidity: ${hum}%`
        );
      }
    }

    // -------- ANIMAL LOGIC --------
    if (lastState.animal !== animalNow) {
      lastState.animal = animalNow;

      if (animalNow) {
        await sendSMS(
          `🚨 Animal DETECTED!\nDistance: ${distance} cm\nPump: ${pump ? "ON" : "OFF"}\nMoisture: ${moisture}%\nTemp: ${temp}°C\nHumidity: ${hum}%`
        );
      } else {
        await sendSMS(
          `✅ Animal LEFT area\nPump: ${pump ? "ON" : "OFF"}`
        );
      }
    }

  } catch (err) {
    console.log("❌ JSON Error");
  }
});

// -------- OFFLINE CHECK --------
setInterval(async () => {
  const now = Date.now();

  if (now - lastDataTime > 10000 && lastState.online) {
    lastState.online = false;

    await sendSMS(
      `⚠️ Device OFFLINE!\nPump STOPPED\nNo data from system`
    );

    lastState.pump = 0;
  }

  if (now - lastDataTime < 5000 && !lastState.online) {
    lastState.online = true;

    await sendSMS(`✅ Device ONLINE\nSystem resumed`);
  }

}, 3000);

// -------- API --------
app.get("/api/data", (req, res) => {
  res.json(latestData);
});

// -------- ROOT --------
app.get("/", (req, res) => {
  res.send("Backend Running ✅");
});

// -------- START --------
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});