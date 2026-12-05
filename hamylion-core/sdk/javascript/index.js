export class Hamylion {
  constructor({ baseUrl, apiKey }) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.apiKey = apiKey;
  }

  async send(type, payload, idempotencyKey) {
    const response = await fetch(this.baseUrl + "/v1/events", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": this.apiKey,
      },
      body: JSON.stringify({ type, payload, idempotency_key: idempotencyKey }),
    });
    if (!response.ok) throw new Error("HAMYLION HTTP " + response.status);
    return response.json();
  }

  async getEvent(eventId) {
    const response = await fetch(this.baseUrl + "/v1/events/" + encodeURIComponent(eventId), {
      headers: { "X-API-Key": this.apiKey },
    });
    if (!response.ok) throw new Error("HAMYLION HTTP " + response.status);
    return response.json();
  }

  async ack(eventId) {
    const response = await fetch(this.baseUrl + "/v1/events/" + encodeURIComponent(eventId) + "/ack", {
      method: "POST",
      headers: { "X-API-Key": this.apiKey },
    });
    if (!response.ok) throw new Error("HAMYLION HTTP " + response.status);
    return response.json();
  }

  async connect({ wsUrl, onEvent, onError }) {
    const socketUrl = new URL(wsUrl);
    if (!["ws:", "wss:"].includes(socketUrl.protocol) || socketUrl.username || socketUrl.password || socketUrl.search || socketUrl.hash) {
      throw new Error("HAMYLION WebSocket URL must use ws/wss without credentials, query, or fragment");
    }

    const ticketResponse = await fetch(this.baseUrl + "/v1/ws-ticket", {
      method: "POST",
      headers: { "X-API-Key": this.apiKey },
    });
    if (!ticketResponse.ok) {
      const error = new Error("HAMYLION ticket HTTP " + ticketResponse.status);
      onError?.(error);
      throw error;
    }

    const { ticket } = await ticketResponse.json();
    if (typeof ticket !== "string" || ticket.length < 32) {
      const error = new Error("HAMYLION returned an invalid WebSocket ticket");
      onError?.(error);
      throw error;
    }

    const ws = new WebSocket(socketUrl.toString());
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "auth", ticket }));
    };
    ws.onmessage = (message) => onEvent?.(JSON.parse(message.data));
    ws.onerror = (error) => onError?.(error);
    return ws;
  }
}
