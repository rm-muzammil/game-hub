import "server-only";

import Pusher from "pusher";

export interface RealtimeNotifier {
  publish(roomCode: string, version: number): Promise<void>;
}

const noopNotifier: RealtimeNotifier = {
  async publish() {},
};

let notifier: RealtimeNotifier | null = null;

export function getRealtimeNotifier(): RealtimeNotifier {
  if (notifier !== null) {
    return notifier;
  }
  const { PUSHER_APP_ID, PUSHER_KEY, PUSHER_SECRET, PUSHER_CLUSTER } =
    process.env;
  if (!PUSHER_APP_ID || !PUSHER_KEY || !PUSHER_SECRET || !PUSHER_CLUSTER) {
    if (PUSHER_APP_ID || PUSHER_KEY || PUSHER_SECRET || PUSHER_CLUSTER) {
      console.warn(
        "Pusher configuration is incomplete; using polling notifications.",
      );
    }
    notifier = noopNotifier;
    return notifier;
  }

  const client = new Pusher({
    appId: PUSHER_APP_ID,
    key: PUSHER_KEY,
    secret: PUSHER_SECRET,
    cluster: PUSHER_CLUSTER,
    useTLS: true,
  });
  notifier = {
    async publish(roomCode, version) {
      await client.trigger(`room-${roomCode}`, "room-updated", { version });
    },
  };
  return notifier;
}

export async function publishRoomUpdate(
  roomCode: string,
  version: number,
): Promise<void> {
  try {
    await getRealtimeNotifier().publish(roomCode, version);
  } catch (error) {
    console.warn("Realtime notification failed; polling remains available.", {
      roomCode,
      version,
      error,
    });
  }
}
