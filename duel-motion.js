export function animateDuel(node, frames, duration, signal) {
  if (!node || signal.aborted || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const animation = node.animate(frames, { duration, easing: "ease-out" });
  const cancel = () => animation.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  return animation.finished.catch(() => {}).finally(() => signal.removeEventListener("abort", cancel));
}

function centerOffset(source, destination) {
  return {
    x: destination.left + destination.width / 2 - source.left - source.width / 2,
    y: destination.top + destination.height / 2 - source.top - source.height / 2,
  };
}

export function animateSummon(node, origin, signal) {
  if (!node || !origin) return;
  const { x, y } = centerOffset(node.getBoundingClientRect(), origin);
  return animateDuel(node, [
    { transform: `translate(${x}px, ${y}px) scale(.8)`, opacity: .45 },
    { transform: "none", opacity: 1 },
  ], 360, signal);
}

export function animateDefeat(node, graveyard, signal) {
  if (!node) return;
  const { x, y } = centerOffset(node.getBoundingClientRect(), graveyard.getBoundingClientRect());
  return animateDuel(node, [
    { transform: "none", opacity: 1 },
    { transform: `translate(${x}px, ${y}px) scale(.25)`, opacity: 0 },
  ], 380, signal);
}

export async function animateSkill(actor, kind, results, cardNode, signal, onImpact) {
  if (signal.aborted) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    onImpact();
    return;
  }
  const source = cardNode(actor);
  const attacking = kind === "attack";
  const target = cardNode(results[0]?.card);
  const meters = new Map(results.map(({ card, changes }) => [
    card,
    changes.flatMap(({ stat, amount }) => {
      const fill = cardNode(card)?.querySelector(`.${stat} .fill`);
      const max = card.definition[stat];
      if (!fill || !max || !amount) return [];
      const end = fill.style.width;
      const start = `${100 * (card[stat] - amount) / max}%`;
      fill.style.width = start;
      return [{ fill, start, end }];
    }),
  ]));
  if (attacking && source && target) {
    const { x, y } = centerOffset(source.getBoundingClientRect(), target.getBoundingClientRect());
    await animateDuel(source, [
      { transform: "none" },
      { transform: `translate(${x * .12}px, ${y * .12}px) scale(1.05)`, offset: .6 },
      { transform: "none" },
    ], 210, signal);
  }
  if (signal.aborted) return;
  onImpact();
  await Promise.all(results.map(async ({ card, changes }) => {
    const node = cardNode(card);
    if (!node) return;
    const tone = attacking ? "#ff6060" : "#76f8ad";
    const floaters = changes.filter(change => change.amount).map(({ stat, amount }) => {
      const floater = document.createElement("span");
      floater.className = `duel-floater ${amount < 0 ? "loss" : "gain"}`;
      floater.textContent = `${amount < 0 ? "−" : "+"}${Math.abs(amount)} ${stat === "magnetite" ? "MT" : stat.toUpperCase()}`;
      floater.setAttribute("aria-hidden", "true");
      node.append(floater);
      return floater;
    });
    try {
      await Promise.all([
        animateDuel(node, [
          { boxShadow: `inset 0 0 20px ${tone}, 0 0 16px ${tone}`, transform: "scale(1.04)" },
          { boxShadow: "none", transform: "none" },
        ], 480, signal),
        ...meters.get(card).map(({ fill, start, end }) => {
          fill.style.width = end;
          return animateDuel(fill, [{ width: start }, { width: end }], 420, signal);
        }),
        ...(!attacking ? [...node.querySelectorAll(".effect-icon")].map(icon =>
          animateDuel(icon, [{ filter: "brightness(2.6)", opacity: .65 }, { filter: "none", opacity: 1 }], 420, signal)) : []),
        ...floaters.map(floater => animateDuel(floater, [
          { transform: "translateY(0)", opacity: 1 },
          { opacity: 1, offset: .5 },
          { transform: "translateY(-32px)", opacity: 0 },
        ], 620, signal)),
      ]);
    } finally {
      for (const floater of floaters) floater.remove();
    }
  }));
}
