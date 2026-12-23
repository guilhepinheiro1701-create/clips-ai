/** Near-black, with one light above the screen and its faint return from below, so glass has something to catch. */
export function Room() {
  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-background" aria-hidden>
      <div className="room-light absolute left-1/2 top-[4%] h-[min(120vw,130vh)] w-[max(110vw,90vh)] -translate-x-1/2 -translate-y-1/2" />
      <div className="room-light absolute left-1/2 top-full h-[90vh] w-[110vw] -translate-x-1/2 -translate-y-1/2 opacity-[0.36]" />
    </div>
  );
}
