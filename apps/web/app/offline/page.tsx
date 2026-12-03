export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center px-6 text-center">
      <div className="grid size-16 place-items-center rounded-2xl bg-cyan-300 text-2xl font-black text-slate-950">
        GH
      </div>
      <h1 className="mt-6 text-3xl font-black text-white">You’re offline</h1>
      <p className="mt-3 text-slate-300">
        Game Hub needs a connection to join rooms and sync moves. Reconnect to
        the internet, then try again.
      </p>
      <a
        className="mt-6 rounded-xl bg-cyan-300 px-5 py-3 font-bold text-slate-950 hover:bg-cyan-200"
        href="/"
      >
        Try again
      </a>
    </main>
  );
}
