"use strict";

const security = require("./passwordResetSecurity");
const { createEmailService } = require("./emailService");

const templates = Object.freeze({
    REGISTRATION: {
        subject: "CineNow - X\u00e1c th\u1ef1c \u0111\u0103ng k\u00fd",
        title: "X\u00e1c th\u1ef1c \u0111\u0103ng k\u00fd t\u00e0i kho\u1ea3n"
    },
    EMAIL_VERIFICATION: {
        subject: "CineNow - X\u00e1c minh email",
        title: "X\u00e1c minh \u0111\u1ecba ch\u1ec9 email"
    }
});

function createVerificationEmailService({
    apiKey,
    from,
    fetchImpl = globalThis.fetch
}) {
    const resetService = createEmailService({
        apiKey,
        from,
        fetchImpl
    });

    async function sendOtp(input = {}) {
        const {
            email,
            otp,
            expiresInMinutes = 5,
            purpose = "PASSWORD_RESET"
        } = input;

        if (purpose === "PASSWORD_RESET") {
            return resetService.sendOtp({
                email,
                otp,
                expiresInMinutes
            });
        }

        if (!Object.hasOwn(templates, purpose)) {
            throw new Error("INVALID_EMAIL_PURPOSE");
        }

        const normalized = security.normalizeEmail(email);

        if (
            !normalized ||
            typeof otp !== "string" ||
            !/^[0-9]{6}$/.test(otp) ||
            !Number.isInteger(expiresInMinutes) ||
            expiresInMinutes < 1 ||
            expiresInMinutes > 15
        ) {
            throw new Error("INVALID_EMAIL_INPUT");
        }

        const template = templates[purpose];

        const message =
            "M\u00e3 OTP c\u1ee7a b\u1ea1n l\u00e0: " + otp +
            ". M\u00e3 c\u00f3 hi\u1ec7u l\u1ef1c trong " +
            expiresInMinutes + " ph\u00fat.";

        const warning =
            "Kh\u00f4ng chia s\u1ebb m\u00e3 OTP v\u1edbi b\u1ea5t k\u1ef3 ai.";

        const html = [
            '<div style="background:#0B0B0B;padding:32px;color:#FFFFFF;font-family:Arial,sans-serif">',
            '<h1 style="color:#E50914">CineNow</h1>',
            '<h2>' + template.title + '</h2>',
            '<p>' + message + '</p>',
            '<div style="background:#222222;padding:20px;text-align:center;font-size:32px;letter-spacing:8px;color:#FFFFFF">',
            otp,
            '</div>',
            '<p>' + warning + '</p>',
            '</div>'
        ].join("");

        let response;

        try {
            response = await fetchImpl(
                "https://api.resend.com/emails",
                {
                    method: "POST",
                    headers: {
                        Authorization: "Bearer " + apiKey,
                        "Content-Type": "application/json"
                    },
                    signal: AbortSignal.timeout(15000),
                    body: JSON.stringify({
                        from,
                        to: [normalized],
                        subject: template.subject,
                        text: message + "\n" + warning,
                        html
                    })
                }
            );
        } catch {
            throw new Error("EMAIL_DELIVERY_FAILED");
        }

        if (!response.ok) {
            throw new Error("EMAIL_DELIVERY_FAILED");
        }

        const result = await response.json().catch(() => null);

        if (
            !result ||
            typeof result.id !== "string" ||
            !result.id.trim()
        ) {
            throw new Error("EMAIL_DELIVERY_FAILED");
        }

        return {
            ok: true,
            id: result.id
        };
    }

    return Object.freeze({ sendOtp });
}

module.exports = {
    createVerificationEmailService
};
