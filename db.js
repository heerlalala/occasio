// db.js
const oracledb = require('oracledb');
require('dotenv').config(); // loads environment variables from .env

// Oracle connection configuration
const dbConfig = {
  user: process.env.DB_USER || 'your_username',
  password: process.env.DB_PASSWORD || 'your_password',
  connectString: process.env.DB_CONNECT_STRING || 'localhost:1521/XEPDB1'
};

// Function to get a connection
async function getConnection() {
  try {
    const connection = await oracledb.getConnection(dbConfig);
    console.log('✅ Connected to Oracle Database successfully!');
    return connection;
  } catch (err) {
    console.error('❌ Database connection error:', err);
  }
}

module.exports = getConnection;
