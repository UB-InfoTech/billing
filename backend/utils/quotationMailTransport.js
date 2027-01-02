const nodemailer = require("nodemailer");

function createQuotationMailTransport() {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    const error = new Error("Email sending is not configured on this server.");
    error.status = 503;
    throw error;
  }
  return nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
    socketTimeout: 45000
  });
}

module.exports = { createQuotationMailTransport };
