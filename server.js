// server.js — cleaned and consolidated for OCCASIO backend
// Features: users, organizers, events (with file upload), bookings, email confirmations (Mailtrap/Gmail)

const fs = require("fs");
const path = require("path");
require("dotenv").config();

const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const multer = require("multer");
const oracledb = require("oracledb");
const nodemailer = require("nodemailer");

const app = express();
const port = process.env.PORT || 3000;

// ---------- Middleware ----------
app.use(cors());
app.use(bodyParser.json());
app.use(express.static("public")); // serve frontend files

// ---------- Oracle Instant Client (Thick) ----------
try {
  // adjust libDir to your Instant Client folder
  if (process.env.ORACLE_LIB_DIR) {
    oracledb.initOracleClient({ libDir: process.env.ORACLE_LIB_DIR });
  } else {
    oracledb.initOracleClient({ libDir: "C:\\Oracle\\instantclient_19_23\\instantclient_23_9" });
  }
  console.log("✅ Oracle Instant Client loaded successfully!");
} catch (err) {
  console.error("❌ Error initializing Oracle client:", err.message || err);
  // do not exit here if you want to run in thin mode; but thick is recommended
  // process.exit(1);
}

// ---------- DB config (from env or fallback) ----------
const dbConfig = {
  user: process.env.DB_USER || "system",
  password: process.env.DB_PASSWORD || "oracle",
  connectString: process.env.DB_CONNECT_STRING || "localhost:1521/XE",
};

// ---------- File upload (multer) ----------
const uploadDir = path.join(__dirname, "public", "uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, Date.now() + "-" + file.originalname.replace(/\s+/g, "_"))
});
// Limit file size (e.g. 5MB) to avoid huge uploads
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// ---------- Email transporter (Mailtrap preferred for testing) ----------
let transporter;
if (process.env.MAIL_HOST) {
  transporter = nodemailer.createTransport({
    host: process.env.MAIL_HOST,
    port: Number(process.env.MAIL_PORT) || 587,
    auth: {
      user: process.env.MAIL_USER,
      pass: process.env.MAIL_PASS
    }
  });
  console.log("✅ Mail transporter configured (MAIL_HOST).");
} else if (process.env.MAIL_SERVICE) {
  transporter = nodemailer.createTransport({
    service: process.env.MAIL_SERVICE,
    auth: {
      user: process.env.MAIL_USER,
      pass: process.env.MAIL_PASS
    }
  });
  console.log("✅ Mail transporter configured (MAIL_SERVICE).");
} else {
  transporter = null;
  console.warn("⚠️ No mail transporter configured. Set MAIL_HOST or MAIL_SERVICE in .env to enable emails.");
}

// Helper to pick property from Oracle row (uppercase keys) or lowercase
function getField(obj, ...names) {
  for (const n of names) {
    if (n in obj) return obj[n];
    const up = n.toUpperCase();
    if (up in obj) return obj[up];
  }
  return undefined;
}

// ---------- Email sending helper ----------
function sendBookingEmail(userEmail, event, tickets) {
  if (!transporter) {
    console.log("📭 Email skipped (no transporter).", { userEmail, event, tickets });
    return;
  }

  const title = getField(event, "title");
  const date = getField(event, "event_date") || getField(event, "EVENT_DATE");
  const venue = getField(event, "venue");

  const mailOptions = {
    from: process.env.MAIL_FROM || process.env.MAIL_USER || "no-reply@occasio.test",
    to: userEmail,
    subject: `Booking Confirmation - ${title}`,
    html: `
      <div style="font-family: Arial, sans-serif; padding: 15px; border-radius: 8px; background: #f5f5f5;">
        <h2 style="color:#0077b6;">🎟️ OCCASIO Booking Confirmed!</h2>
        <p>Your booking for <strong>${title}</strong> is confirmed.</p>
        <p><b>Date:</b> ${date}<br>
           <b>Venue:</b> ${venue}<br>
           <b>Tickets:</b> ${tickets}</p>
        <p>We look forward to seeing you at the event!<br><br>— Team OCCASIO</p>
      </div>
    `
  };

  transporter.sendMail(mailOptions, (err, info) => {
    if (err) console.error("❌ Email send error:", err);
    else console.log(`📩 Confirmation email queued to ${userEmail}`);
  });
}

// ---------- Routes ----------

// Root
app.get("/", (req, res) => {
  res.send("🚀 Occasio Backend is running successfully!");
});

///// USERS /////

// Register user
// Register user (with full name)
app.post("/register", async (req, res) => {
  const { name, email, password } = req.body;
  if (!email || !password || !name) {
    return res.status(400).json({ message: "Name, email, and password are required." });
  }

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);

    await conn.execute(
      `INSERT INTO users (username, full_name, password, created_at)
       VALUES (:email, :name, :password, SYSDATE)`,
      { email, name, password },
      { autoCommit: true }
    );

    res.json({ message: "✅ User registered successfully!" });
  } catch (err) {
    console.error("❌ User registration error:", err.message || err);
    res.status(500).json({ message: "Registration failed: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Login user
app.post("/login", async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: "Username and password required." });

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT username, created_at FROM users WHERE username = :username AND password = :password`,
      { username, password },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    if (result.rows && result.rows.length > 0) {
      res.json({ message: "✅ Login successful!", user: result.rows[0] });
    } else {
      res.status(401).json({ message: "❌ Invalid username or password" });
    }
  } catch (err) {
    console.error("❌ Login error:", err.message || err);
    res.status(500).json({ error: err.message || err });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Get user profile
// Get user profile
app.get("/getUser/:email", async (req, res) => {
  // Get all bookings for organizer’s events
app.get("/getOrganizerBookings/:email", async (req, res) => {
  const email = req.params.email;
  let conn;

  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT e.title, b.user_email, b.tickets, 
              TO_CHAR(b.booked_at, 'DD-Mon-YYYY HH24:MI') AS booked_at
       FROM bookings b 
       JOIN events e ON b.event_id = e.event_id
       WHERE e.organizer_email = :email
       ORDER BY b.booked_at DESC`,
      { email },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    res.json(result.rows || []);
  } catch (err) {
    console.error("❌ Organizer bookings fetch error:", err);
    res.status(500).json({ message: "Error loading organizer bookings." });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Get payments for organizer’s events
app.get("/getOrganizerPayments/:email", async (req, res) => {
  const email = req.params.email;
  let conn;

  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT p.payment_id, p.user_email, p.event_name, p.ticket_type, 
              p.total_amount, p.seat_numbers
       FROM payments p
       JOIN events e ON p.event_name = e.title
       WHERE e.organizer_email = :email`,
      { email },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    res.json(result.rows || []);
  } catch (err) {
    console.error("❌ Organizer payments fetch error:", err);
    res.status(500).json({ message: "Error loading payments." });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

  const email = req.params.email;
  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT full_name, username, TO_CHAR(created_at, 'Month YYYY') AS member_since 
       FROM users 
       WHERE username = :email`,
      { email },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: "User not found" });
    }

    const row = result.rows[0];
    res.json({
      name: getField(row, "full_name"),
      username: getField(row, "username"),
      memberSince: getField(row, "member_since")
    });
  } catch (err) {
    console.error("❌ Error fetching user:", err.message || err);
    res.status(500).json({ message: "Error fetching user details: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

///// ORGANIZERS /////

// Register organizer
app.post("/registerOrganizer", async (req, res) => {
  const { org_name, email, password } = req.body;
  if (!org_name || !email || !password) return res.status(400).json({ message: "All fields required" });

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    await conn.execute(
      `INSERT INTO organizers (org_name, email, password, created_at) VALUES (:org_name, :email, :password, SYSDATE)`,
      { org_name, email, password },
      { autoCommit: true }
    );
    res.json({ message: "✅ Organizer registered successfully!" });
  } catch (err) {
    console.error("❌ Organizer registration error:", err.message || err);
    res.status(500).json({ message: "Registration failed: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Login organizer
app.post("/loginOrganizer", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ message: "Email and password required." });

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT org_name, email, created_at FROM organizers WHERE email = :email AND password = :password`,
      { email, password },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    if (result.rows && result.rows.length > 0) {
      res.json({ message: "✅ Organizer login successful!", organizer: result.rows[0] });
    } else {
      res.status(401).json({ message: "❌ Invalid credentials" });
    }
  } catch (err) {
    console.error("❌ Organizer login error:", err.message || err);
    res.status(500).json({ message: "Login failed: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Get organizer
app.get("/getOrganizer/:email", async (req, res) => {
  const email = (req.params.email || "").trim().toLowerCase();
  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT org_name, TO_CHAR(created_at, 'Month YYYY') AS member_since 
       FROM organizers 
       WHERE LOWER(email) = :email`,
      { email },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    if (!result.rows || result.rows.length === 0) {
      console.log("No match for organizer email:", email);
      return res.status(404).json({ message: "Organizer not found" });
    }

    const row = result.rows[0];
    res.json({
      org_name: row.ORG_NAME || row.org_name,
      memberSince: row.MEMBER_SINCE || row.member_since,
    });
  } catch (err) {
    console.error("❌ Error fetching organizer:", err);
    res.status(500).json({ message: "Error fetching details: " + err.message });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

///// EVENTS /////

// Add event (with optional image)
// ✅ Add event (fixed version)
app.post("/addEvent", upload.single("image"), async (req, res) => {
  const { organizer_email, title, description, event_date, venue, category, price } = req.body;
  const imagePath = req.file ? `/uploads/${req.file.filename}` : null;

  if (!organizer_email || !title || !event_date || !venue || !price) {
    return res.status(400).json({ message: "Missing required fields (check price)." });
  }

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);

    await conn.execute(
      `INSERT INTO events 
       (organizer_email, title, description, event_date, venue, category, price, image_path, created_at)a
       VALUES 
       (:organizer_email, :title, :description, TO_DATE(:event_date, 'YYYY-MM-DD'),
        :venue, :category, TO_NUMBER(:price), :imagePath, SYSDATE)`,
      { organizer_email, title, description, event_date, venue, category, price, imagePath },
      { autoCommit: true }
    );

    res.json({ message: "✅ Event added successfully!" });
  } catch (err) {
    console.error("❌ Error adding event:", err.message || err);
    res.status(500).json({ message: "Error adding event: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Legacy / compatibility events route (small list for users)
app.get("/events", async (req, res) => {
  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT title, description, TO_CHAR(event_date, 'DD-Mon-YYYY') AS event_date, venue FROM events ORDER BY event_date`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    res.json(result.rows || []);
  } catch (err) {
    console.error("❌ Error fetching events:", err.message || err);
    res.status(500).json({ message: "Failed to fetch events: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Preferred: getAllEvents returns full event object for frontend (used by dynamic events page)
// ✅ Updated getAllEvents route
// ✅ Fetch all events for users (includes price)
app.get("/getAllEvents", async (req, res) => {
  let conn;

  try {
    conn = await oracledb.getConnection(dbConfig);

    const result = await conn.execute(
      `SELECT 
         event_id, 
         title, 
         description, 
         TO_CHAR(event_date, 'YYYY-MM-DD') AS event_date, 
         venue, 
         category, 
         NVL(image_path, '') AS image_path, 
         NVL(price, 0) AS price
       FROM events
       ORDER BY created_at DESC`,
      [],
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    console.log("✅ /getAllEvents fetched:", result.rows.length, "records");
    res.json(result.rows || []);
  } catch (err) {
    console.error("❌ Error fetching events:", err);
    res.status(500).json({ message: "Error fetching events: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// ✅ Fetch events for a specific organizer (used in organizer-dashboard.html)
app.get("/getEvents/:email", async (req, res) => {
  const email = (req.params.email || "").trim().toLowerCase();
  let conn;

  try {
    conn = await oracledb.getConnection(dbConfig);

    const result = await conn.execute(
      `SELECT 
         event_id, 
         title, 
         description, 
         TO_CHAR(event_date, 'YYYY-MM-DD') AS event_date,
         venue, 
         category, 
         NVL(price, 0) AS price,
         NVL(image_path, '') AS image_path
       FROM events
       WHERE LOWER(organizer_email) = :email
       ORDER BY created_at DESC`,
      { email },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    console.log(`✅ /getEvents fetched ${result.rows.length} events for ${email}`);
    res.json(result.rows || []);
  } catch (err) {
    console.error("❌ Error fetching organizer events:", err);
    res.status(500).json({ message: "Error fetching events: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

///// BOOKINGS /////

// Book event (with email confirmation)
app.post("/bookEvent", async (req, res) => {
  const { user_email, event_id, tickets } = req.body;
  if (!user_email || !event_id || !tickets) return res.status(400).json({ message: "Missing booking details" });

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);

    await conn.execute(
      `INSERT INTO bookings (user_email, event_id, tickets, booked_at) VALUES (:user_email, :event_id, :tickets, SYSDATE)`,
      { user_email, event_id, tickets },
      { autoCommit: true }
    );

    const r = await conn.execute(
      `SELECT title, TO_CHAR(event_date,'YYYY-MM-DD') AS event_date, venue FROM events WHERE event_id = :event_id`,
      { event_id },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );

    if (r.rows && r.rows.length > 0) sendBookingEmail(user_email, r.rows[0], tickets);

    res.json({ message: "✅ Booking successful! Confirmation sent via email (if configured)." });
  } catch (err) {
    console.error("❌ Booking error:", err.message || err);
    res.status(500).json({ message: "Booking failed: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Get user's bookings
app.get("/getUserBookings/:email", async (req, res) => {
  const email = req.params.email;
  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT b.booking_id, e.title, TO_CHAR(e.event_date, 'YYYY-MM-DD') AS event_date, e.venue, b.tickets, TO_CHAR(b.booked_at,'YYYY-MM-DD HH24:MI') AS booked_at
       FROM bookings b JOIN events e ON b.event_id = e.event_id
       WHERE b.user_email = :email ORDER BY b.booked_at DESC`,
      { email },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    res.json(result.rows || []);
  } catch (err) {
    console.error("❌ Fetch bookings error:", err.message || err);
    res.status(500).json({ message: "Error loading bookings: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Get organizer's events
// ✅ Update Event
app.put("/updateEvent/:event_id", upload.single("image"), async (req, res) => {
  const event_id = req.params.event_id;
  const { title, description, event_date, venue, category, price } = req.body;
  const imagePath = req.file ? `/uploads/${req.file.filename}` : null;

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);

    await conn.execute(
      `UPDATE events 
       SET title = :title,
           description = :description,
           event_date = TO_DATE(:event_date, 'YYYY-MM-DD'),
           venue = :venue,
           category = :category,
           price = TO_NUMBER(:price),
           image_path = COALESCE(:imagePath, image_path)
       WHERE event_id = :event_id`,
      { title, description, event_date, venue, category, price, imagePath, event_id },
      { autoCommit: true }
    );

    res.json({ message: "✅ Event updated successfully!" });
  } catch (err) {
    console.error("❌ Error updating event:", err.message || err);
    res.status(500).json({ message: "Error updating event: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// ✅ Delete Event
app.delete("/deleteEvent/:event_id", async (req, res) => {
  const event_id = req.params.event_id;

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    await conn.execute(`DELETE FROM events WHERE event_id = :event_id`, { event_id }, { autoCommit: true });
    res.json({ message: "🗑️ Event deleted successfully!" });
  } catch (err) {
    console.error("❌ Error deleting event:", err.message || err);
    res.status(500).json({ message: "Error deleting event: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Cancel booking
app.delete("/cancelBooking/:booking_id", async (req, res) => {
  const booking_id = req.params.booking_id;
  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    await conn.execute(`DELETE FROM bookings WHERE booking_id = :booking_id`, { booking_id }, { autoCommit: true });
    res.json({ message: "✅ Booking cancelled successfully." });
  } catch (err) {
    console.error("❌ Cancel booking error:", err.message || err);
    res.status(500).json({ message: "Failed to cancel booking: " + (err.message || err) });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// ---------- SAVE PAYMENT INFO ----------
app.post("/savePayment", async (req, res) => {
  const { payment_id, user_email, event_name, ticket_type, seat_numbers, total_amount } = req.body;

  if (!payment_id || !user_email || !event_name) {
    return res.status(400).json({ message: "Missing payment details." });
  }

  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    await conn.execute(
      `INSERT INTO payments (payment_id, user_email, event_name, ticket_type, seat_numbers, total_amount)
       VALUES (:payment_id, :user_email, :event_name, :ticket_type, :seat_numbers, :total_amount)`,
      { payment_id, user_email, event_name, ticket_type, seat_numbers, total_amount },
      { autoCommit: true }
    );

    console.log(`💾 Payment saved for ${user_email} (${payment_id})`);
    res.json({ message: "Payment recorded successfully!" });
  } catch (err) {
    console.error("❌ Error saving payment:", err.message || err);
    res.status(500).json({ message: "Error saving payment.", error: err });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// ---------- SEND TICKET EMAIL AFTER QR PAYMENT (NO EMAIL - SIMULATED SUCCESS) ----------
app.post("/sendTicketEmail", async (req, res) => {
  const { email, event, message } = req.body;

  if (!email || !event || !message) {
    return res.status(400).json({ message: "Missing email, event, or message data." });
  }

  try {
    console.log(`🎟️ Simulated booking confirmation for ${email} - ${event}`);

    // ⚡ Directly insert into BOOKINGS table so the booking shows in profile.html
    let conn;
    try {
      conn = await oracledb.getConnection(dbConfig);

      // First find event_id for that event title
      const evRes = await conn.execute(
        `SELECT event_id FROM events WHERE LOWER(title) = LOWER(:title)`,
        { title: event },
        { outFormat: oracledb.OUT_FORMAT_OBJECT }
      );

      if (!evRes.rows || evRes.rows.length === 0) {
        return res.status(404).json({ message: "Event not found in database." });
      }

      const event_id = evRes.rows[0].EVENT_ID;

      // Insert a new booking record (simulate success)
      await conn.execute(
        `INSERT INTO bookings (user_email, event_id, tickets, booked_at)
         VALUES (:email, :event_id, 1, SYSDATE)`,
        { email, event_id },
        { autoCommit: true }
      );

      console.log(`✅ Booking saved for ${email} → event_id ${event_id}`);
    } catch (dbErr) {
      console.error("❌ DB error saving booking:", dbErr);
    } finally {
      if (conn) try { await conn.close(); } catch (_) {}
    }

    // Respond as if email sent (frontend expects success)
    return res.json({ message: "✅ Booking confirmed and added to profile!" });

  } catch (err) {
    console.error("❌ Simulated booking error:", err);
    res.status(500).json({ message: "Booking confirmation failed." });
  }
});

// Fetch all bookings for an organizer’s events
app.get("/getOrganizerBookings/:email", async (req, res) => {
  const email = req.params.email;
  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT e.title, b.user_email, b.tickets, TO_CHAR(b.booked_at, 'YYYY-MM-DD HH24:MI') AS booked_at
       FROM bookings b
       JOIN events e ON b.event_id = e.event_id
       WHERE e.organizer_email = :email
       ORDER BY b.booked_at DESC`,
      { email },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    res.json(result.rows || []);
  } catch (err) {
    console.error("❌ Error fetching organizer bookings:", err);
    res.status(500).json({ message: "Error fetching bookings." });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// Fetch all payments related to organizer’s events
app.get("/getOrganizerPayments/:email", async (req, res) => {
  const email = req.params.email;
  let conn;
  try {
    conn = await oracledb.getConnection(dbConfig);
    const result = await conn.execute(
      `SELECT p.user_email, p.event_name, p.ticket_type, p.seat_numbers, p.total_amount
       FROM payments p
       JOIN events e ON p.event_name = e.title
       WHERE e.organizer_email = :email
       ORDER BY p.total_amount DESC`,
      { email },
      { outFormat: oracledb.OUT_FORMAT_OBJECT }
    );
    res.json(result.rows || []);
  } catch (err) {
    console.error("❌ Error fetching organizer payments:", err);
    res.status(500).json({ message: "Error fetching payments." });
  } finally {
    if (conn) try { await conn.close(); } catch (_) {}
  }
});

// ---------- Start server ----------
app.listen(port, () => console.log(`🚀 OCCASIO Server running at http://localhost:${port}`));
