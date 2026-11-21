import type { Revision } from "@/features/workspace/model";

/** The mock's generated bakery app, standing in for the CloudFront preview frame. */
export function PreviewApp({
  revision,
  device,
}: {
  revision: Revision;
  device: "desktop" | "phone";
}) {
  const slots = revision.number >= 4;
  return (
    <div className="pv-host">
      <div className="app" data-device={device}>
        <div className="gen">
          <header>
            <small>Crumb &amp; Co</small>
            <h4>
              Saturday bake,
              <br />
              28 November
            </h4>
            <p>Order by Thursday 6 pm. Collect from 14 Mill Lane.</p>
          </header>
          <ul>
            {[
              ["Country sourdough", "900 g, baked dark", "₹320", "1"],
              ["Cardamom buns", "Box of four", "₹260", "1"],
              ["Seeded rye", "750 g, sliced on request", "₹340", "0"],
            ].map(([name, note, price, qty]) => (
              <li key={name}>
                <div>
                  <b>{name}</b>
                  <span>{note}</span>
                </div>
                <span className="price">{price}</span>
                <span className="qty">
                  <em>−</em>
                  <em>{qty}</em>
                  <em>+</em>
                </span>
              </li>
            ))}
          </ul>
          {slots ? (
            <div className="slots">
              <b>Pickup time</b>
              <div>
                {["8:00", "8:30", "9:00", "9:30", "10:00", "10:30", "11:00", "11:30"].map(
                  (time) => (
                    <span key={time} className={time === "9:30" ? "on" : undefined}>
                      {time}
                    </span>
                  ),
                )}
              </div>
            </div>
          ) : null}
          <footer>
            <div>
              <b>₹580</b>2 items{slots ? ", pickup at 9:30" : ""}
            </div>
            <button type="button">Place order</button>
          </footer>
        </div>
      </div>
    </div>
  );
}
