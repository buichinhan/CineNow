"use strict";

function base64Url(value) {
    return Buffer.from(value)
        .toString("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");
}

function encodeHeader(value) {
    return "=?UTF-8?B?" +
        Buffer.from(value, "utf8").toString("base64") +
        "?=";
}

function createGmailEmailService({
    clientId,
    clientSecret,
    refreshToken,
    senderEmail,
    fetchImpl = globalThis.fetch
} = {}) {
    if (
        typeof clientId !== "string" ||
        !clientId.trim() ||
        typeof clientSecret !== "string" ||
        !clientSecret.trim() ||
        typeof refreshToken !== "string" ||
        !refreshToken.trim()
    ) {
        throw new Error("GMAIL_OAUTH_CONFIG_MISSING");
    }

    if (
        typeof senderEmail !== "string" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)
    ) {
        throw new Error("INVALID_GMAIL_SENDER");
    }

    if (typeof fetchImpl !== "function") {
        throw new Error("FETCH_NOT_AVAILABLE");
    }

    let cachedToken = null;
    let tokenExpiresAt = 0;
    let refreshPromise = null;

    async function getAccessToken() {
        if (
            cachedToken &&
            Date.now() < tokenExpiresAt - 60000
        ) {
            return cachedToken;
        }

        if (refreshPromise) return refreshPromise;

        refreshPromise = (async () => {
            let response;

            try {
                response = await fetchImpl(
                    "https://oauth2.googleapis.com/token",
                    {
                        method: "POST",
                        headers: {
                            "Content-Type":
                                "application/x-www-form-urlencoded"
                        },
                        body: new URLSearchParams({
                            client_id: clientId,
                            client_secret: clientSecret,
                            refresh_token: refreshToken,
                            grant_type: "refresh_token"
                        }),
                        signal: AbortSignal.timeout(15000)
                    }
                );
            } catch {
                throw new Error("GMAIL_OAUTH_NETWORK_ERROR");
            }

            if (!response.ok) {
                cachedToken = null;
                throw new Error("GMAIL_OAUTH_REFRESH_FAILED");
            }

            const result = await response.json();

            if (
                !result ||
                typeof result.access_token !== "string" ||
                !result.access_token ||
                !Number.isFinite(result.expires_in) ||
                result.expires_in <= 0
            ) {
                throw new Error("GMAIL_OAUTH_INVALID_RESPONSE");
            }

            cachedToken = result.access_token;
            tokenExpiresAt =
                Date.now() + result.expires_in * 1000;

            return cachedToken;
        })();

        try {
            return await refreshPromise;
        } finally {
            refreshPromise = null;
        }
    }

    async function sendMail({
        to,
        subject,
        text,
        html
    } = {}) {
        if (
            typeof to !== "string" ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)
        ) {
            throw new Error("INVALID_RECIPIENT");
        }

        if (
            typeof subject !== "string" ||
            !subject.trim() ||
            /[\r\n]/.test(subject)
        ) {
            throw new Error("INVALID_EMAIL_SUBJECT");
        }

        if (
            typeof text !== "string" ||
            !text ||
            typeof html !== "string" ||
            !html
        ) {
            throw new Error("INVALID_EMAIL_CONTENT");
        }

        const boundary =
            "CineNow_" +
            require("node:crypto").randomBytes(18).toString("hex");

        const mime = [
            "From: CineNow <" + senderEmail + ">",
            "To: " + to,
            "Subject: " + encodeHeader(subject),
            "MIME-Version: 1.0",
            'Content-Type: multipart/alternative; boundary="' +
                boundary + '"',
            "",
            "--" + boundary,
            'Content-Type: text/plain; charset="UTF-8"',
            "Content-Transfer-Encoding: base64",
            "",
            Buffer.from(text, "utf8").toString("base64"),
            "--" + boundary,
            'Content-Type: text/html; charset="UTF-8"',
            "Content-Transfer-Encoding: base64",
            "",
            Buffer.from(html, "utf8").toString("base64"),
            "--" + boundary + "--",
            ""
        ].join("\r\n");

        const raw = base64Url(mime);
        const token = await getAccessToken();

        let response;

        try {
            response = await fetchImpl(
                "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                {
                    method: "POST",
                    headers: {
                        Authorization: "Bearer " + token,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({ raw }),
                    signal: AbortSignal.timeout(20000)
                }
            );
        } catch {
            throw new Error("GMAIL_SEND_NETWORK_ERROR");
        }

        if (!response.ok) {
            if (response.status === 401) {
                cachedToken = null;
                tokenExpiresAt = 0;
            }

            throw new Error("GMAIL_SEND_FAILED");
        }

        const result = await response.json();

        if (
            !result ||
            typeof result.id !== "string" ||
            !result.id
        ) {
            throw new Error("GMAIL_INVALID_RESPONSE");
        }

        return {
            ok: true,
            id: result.id
        };
    }

    return Object.freeze({
        sendMail
    });
}

module.exports = {
    createGmailEmailService
};
