"use strict";

const security = require("./passwordResetSecurity");

const {
    createGmailEmailService
} = require("./gmailEmailService");

const templates = Object.freeze({
    REGISTRATION: {
        subject: "CineNow - X\u00e1c th\u1ef1c \u0111\u0103ng k\u00fd",
        title: "X\u00e1c th\u1ef1c \u0111\u0103ng k\u00fd t\u00e0i kho\u1ea3n",
        description: "Ch\u00fang t\u00f4i \u0111\u00e3 nh\u1eadn \u0111\u01b0\u1ee3c y\u00eau c\u1ea7u \u0111\u0103ng k\u00fd t\u00e0i kho\u1ea3n CineNow."
    },
    EMAIL_VERIFICATION: {
        subject: "CineNow - X\u00e1c minh email",
        title: "X\u00e1c minh \u0111\u1ecba ch\u1ec9 email",
        description: "S\u1eed d\u1ee5ng m\u00e3 n\u00e0y \u0111\u1ec3 x\u00e1c minh \u0111\u1ecba ch\u1ec9 email c\u1ee7a b\u1ea1n."
    },
    PASSWORD_RESET: {
        subject: "CineNow - M\u00e3 x\u00e1c th\u1ef1c \u0111\u1eb7t l\u1ea1i m\u1eadt kh\u1ea9u",
        title: "Kh\u00f4i ph\u1ee5c m\u1eadt kh\u1ea9u",
        description: "Ch\u00fang t\u00f4i \u0111\u00e3 nh\u1eadn \u0111\u01b0\u1ee3c y\u00eau c\u1ea7u \u0111\u1eb7t l\u1ea1i m\u1eadt kh\u1ea9u."
    }
});

function createVerificationEmailService({
    clientId,
    clientSecret,
    refreshToken,
    senderEmail,
    fetchImpl = globalThis.fetch
} = {}) {
    const gmail = createGmailEmailService({
        clientId,
        clientSecret,
        refreshToken,
        senderEmail,
        fetchImpl
    });

    async function sendOtp(input = {}) {
        const {
            email,
            otp,
            expiresInMinutes = 5,
            purpose = "PASSWORD_RESET"
        } = input;

        const template = templates[purpose];
        const normalized = security.normalizeEmail(email);

        if (
            !template ||
            !normalized ||
            typeof otp !== "string" ||
            !/^[0-9]{6}$/.test(otp) ||
            !Number.isInteger(expiresInMinutes) ||
            expiresInMinutes < 1 ||
            expiresInMinutes > 15
        ) {
            throw new Error("INVALID_EMAIL_INPUT");
        }

        const message =
            "M\u00e3 OTP c\u1ee7a b\u1ea1n l\u00e0: " + otp +
            ". M\u00e3 c\u00f3 hi\u1ec7u l\u1ef1c trong " +
            expiresInMinutes + " ph\u00fat.";

        const warning =
            "Kh\u00f4ng chia s\u1ebb m\u00e3 OTP v\u1edbi b\u1ea5t k\u1ef3 ai.";

        const html = [
            '<!DOCTYPE html><html lang="vi"><meta charset="UTF-8">',
            '<body style="margin:0;background:#0B0B0B;padding:24px;color:#FFFFFF;font-family:Arial,sans-serif">',
            '<div style="max-width:520px;margin:auto;background:#171717;padding:32px;border-radius:16px">',
            '<h1 style="color:#E50914;text-align:center">CINENOW</h1>',
            '<h2 style="text-align:center">',
            template.title,
            '</h2>',
            '<p style="color:#DDDDDD;line-height:1.7">',
            template.description,
            '</p>',
            '<p style="color:#AAAAAA;text-align:center">M\u00c3 X\u00c1C TH\u1ef0C</p>',
            '<div style="background:#0B0B0B;border:1px solid #E50914;border-radius:12px;padding:20px;text-align:center;font-size:36px;font-weight:bold;letter-spacing:8px;color:#FFFFFF">',
            otp,
            '</div>',
            '<p style="text-align:center;color:#AAAAAA">M\u00e3 c\u00f3 hi\u1ec7u l\u1ef1c trong ',
            String(expiresInMinutes),
            ' ph\u00fat.</p>',
            '<p style="color:#AAAAAA;line-height:1.7">',
            warning,
            '</p>',
            '<p style="text-align:center;color:#888888">CineNow</p>',
            '</div></body></html>'
        ].join("");

        return gmail.sendMail({
            to: normalized,
            subject: template.subject,
            text: [
                "CINENOW",
                "",
                template.title,
                template.description,
                "",
                message,
                warning
            ].join("\n"),
            html
        });
    }

    return Object.freeze({ sendOtp });
}

module.exports = {
    createVerificationEmailService
};
