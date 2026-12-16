"use strict";

const { normalizeEmail } = require("./passwordResetSecurity");

function createEmailService({
    apiKey,
    from,
    fetchImpl = globalThis.fetch
}) {
    if (
        typeof apiKey !== "string" ||
        !/^re_[A-Za-z0-9_-]+$/.test(apiKey)
    ) {
        throw new Error("INVALID_RESEND_API_KEY");
    }

    if (
        typeof from !== "string" ||
        !from.trim() ||
        /[\r\n]/.test(from)
    ) {
        throw new Error("INVALID_EMAIL_SENDER");
    }

    if (typeof fetchImpl !== "function") {
        throw new Error("FETCH_NOT_AVAILABLE");
    }

    async function sendOtp({
        email,
        otp,
        expiresInMinutes = 5
    } = {}) {
        const recipient = normalizeEmail(email);

        if (!recipient) {
            throw new Error("INVALID_RECIPIENT");
        }

        if (
            typeof otp !== "string" ||
            !/^\d{6}$/.test(otp)
        ) {
            throw new Error("INVALID_OTP");
        }

        if (
            !Number.isInteger(expiresInMinutes) ||
            expiresInMinutes < 1 ||
            expiresInMinutes > 15
        ) {
            throw new Error("INVALID_OTP_EXPIRATION");
        }

        const subject = "CineNow - Mã xác thực đặt lại mật khẩu";

        const text = [
            "CINENOW",
            "",
            "Mã xác thực của bạn: " + otp,
            "Mã có hiệu lực trong " + expiresInMinutes + " phút.",
            "",
            "Không chia sẻ mã này với bất kỳ ai.",
            "Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này."
        ].join("\n");

        const html = `
<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
</head>
<body style="margin:0;padding:24px;background:#0B0B0B;font-family:Arial,sans-serif;color:#FFFFFF;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr>
<td align="center">
<table role="presentation" width="100%" style="max-width:520px;background:#171717;border-radius:16px;border:1px solid #333333;">
<tr>
<td style="padding:32px;text-align:center;">
<h1 style="color:#E50914;font-size:32px;margin:0 0 28px;">CINENOW</h1>

<h2 style="font-size:22px;color:#FFFFFF;">
Khôi phục mật khẩu
</h2>

<p style="color:#DDDDDD;line-height:1.7;">
Chúng tôi đã nhận được yêu cầu đặt lại mật khẩu tài khoản CineNow của bạn.
</p>

<p style="color:#AAAAAA;font-size:12px;">
MÃ XÁC THỰC CỦA BẠN
</p>

<div style="background:#0B0B0B;border:1px solid #E50914;border-radius:12px;padding:20px;font-size:36px;font-weight:bold;letter-spacing:8px;color:#FFFFFF;">
${otp}
</div>

<p style="color:#AAAAAA;">
Mã có hiệu lực trong ${expiresInMinutes} phút.
</p>

<hr style="border:0;border-top:1px solid #333333;margin:28px 0;">

<p style="color:#AAAAAA;font-size:13px;line-height:1.7;">
Không chia sẻ mã OTP với bất kỳ ai.
Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.
</p>

<p style="color:#888888;font-size:12px;">
CineNow
</p>

</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;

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
                    body: JSON.stringify({
                        from,
                        to: [recipient],
                        subject,
                        html,
                        text
                    }),
                    signal: AbortSignal.timeout(15000)
                }
            );
        } catch {
            throw new Error("EMAIL_NETWORK_ERROR");
        }

        if (!response.ok) {
            throw new Error(
                "EMAIL_PROVIDER_HTTP_" + response.status
            );
        }

        const result = await response.json();

        if (
            !result ||
            typeof result.id !== "string" ||
            !result.id
        ) {
            throw new Error("EMAIL_PROVIDER_INVALID_RESPONSE");
        }

        return {
            ok: true,
            id: result.id
        };
    }

    return Object.freeze({ sendOtp });
}

module.exports = {
    createEmailService
};
