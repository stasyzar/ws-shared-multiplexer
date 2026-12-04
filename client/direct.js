export function initDirectMode(onMessageCallback) {
    const socket = new WebSocket(`ws://${location.host}`);

    socket.onmessage = (event) => {
        try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'DATA') {
                onMessageCallback(`[#${msg.seq}] ${msg.payload}`);
                return;
            }
        } catch {
        }
        onMessageCallback(event.data);
    }

    return {
        send: (text) => {
            if (socket.readyState === WebSocket.OPEN) {
                socket.send(text);
            }
        }
    };
}