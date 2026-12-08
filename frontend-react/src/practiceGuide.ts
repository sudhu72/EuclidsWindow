// Tutorial content for the Practice tab, from the "Systematic Problem
// Solving: Pólya's Loop & the Want / Have / Plan Grid" guide.

export const AREA_INFO = {
  want: {
    icon: "🎯",
    title: "Want",
    tip: "The exact target quantity or decision, with units.",
    // Prompts, not sample answers: a worked example here would belong to one
    // problem and mislead on every other (an acid mixture under a ladder).
    placeholder: "What exactly is asked for? Name it, with units.",
  },
  have: {
    icon: "📦",
    title: "Have",
    tip: "Every given number, rule and condition, with units. No calculating yet.",
    placeholder: "• every number, with its units\n• every rule or condition\n• anything that stays constant",
  },
  plan: {
    icon: "🌉",
    title: "Plan",
    tip: "One strategy: the formula, law or schema that bridges Have to Want.",
    placeholder: "Which formula, law or pattern links what you have to what you want?",
  },
  execute: {
    icon: "⚙️",
    title: "Execute",
    tip: "Carry out the plan, state the answer, then verify: units, sign, sanity.",
    placeholder: "Carry out the plan, one step per line…",
  },
} as const;

export const LOOP = [
  ["Understand", "Fill Want and Have. Don't write an equation until you can summarize the situation in one plain sentence."],
  ["Plan", "Pick a single strategy before calculating. Name the bridge between what you have and what you want."],
  ["Execute", "Carry out the algebra or logic cleanly. The strategy is locked in, so you only think about mechanics."],
  ["Verify", "Does the result make physical, logical and dimensional sense? Check signs, units and boundary behavior."],
];

export const HABITS = [
  ["Cover the question", "Hide the last sentence while you read the setup, so you map the relationships before chasing an answer."],
  ["Use a fixed template", "Fill the Want | Have | Plan grid for every problem for two weeks, even easy ones. That's how it becomes automatic."],
  ["Work backward from the target", "When stuck, look only at Want and ask: what single quantity do I need right before this answer? Step back one link at a time until you reach Have."],
];

export interface WorkedExample {
  key: string;
  title: string;
  problem: string;
  want: string;
  have: string[];
  plan: string;
  why: string;
  execute: string;
  verify: string;
}

export const EXAMPLES: WorkedExample[] = [
  {
    key: "monty",
    title: "Probability: Monty Hall",
    problem:
      "You are on a game show with 3 doors: 1 hides a car and 2 hide goats. You pick Door 1. The host (Monty), who knows what is behind every door, opens Door 3 to reveal a goat. Should you switch to Door 2, or stay with Door 1?",
    want: "Decide whether switching to Door 2 gives a higher probability of winning than staying with Door 1.",
    have: [
      "3 doors total: 1 car, 2 goats.",
      "Initial pick: Door 1 (blind guess).",
      "Host's rule: Monty **must** open an unpicked door containing a goat.",
      "Current state: Door 3 is open (goat); Doors 1 and 2 remain closed.",
    ],
    plan: "Map out all 3 equally likely starting locations for the car, apply Monty's rule to each case, and count how often Switching wins vs. Staying.",
    why: "Writing the host's rule in HAVE locks in that Monty is not opening doors at random. He is filtering out a goat.",
    execute:
      "Each case has probability $\\tfrac13$.\n\n- **Car behind 1:** Monty opens 2 or 3. Switching loses.\n- **Car behind 2:** Monty must open 3. Switching wins.\n- **Car behind 3:** Monty must open 2. Switching wins.",
    verify:
      "Switching wins 2 of 3 cases ($\\tfrac23$), staying wins 1 of 3 ($\\tfrac13$). Your first pick had a $\\tfrac23$ chance of missing the car; opening a goat door doesn't erase that, it concentrates it on the one remaining door.",
  },
  {
    key: "mixture",
    title: "Algebra: Mixture",
    problem:
      "A chemist has 20 liters of a 10% acid solution. How many liters of a 30% acid solution must be added to create a final mixture that is 15% acid?",
    want: "$x$: liters of **30% acid solution** to add.",
    have: ["Batch 1: 20 L at 10% acid.", "Batch 2: $x$ L at 30% acid.", "Final mix: $(20 + x)$ L at 15% acid."],
    plan: "Write one conservation equation tracking **pure acid**: (acid in batch 1) + (acid in batch 2) = (acid in final mix). Solve for $x$.",
    why: "Tracking only pure acid removes the urge to build separate equations for water volume and total volume.",
    execute:
      "$$0.10(20) + 0.30x = 0.15(20 + x)$$\n$$2 + 0.30x = 3 + 0.15x \\;\\Rightarrow\\; 0.15x = 1 \\;\\Rightarrow\\; x = \\tfrac{20}{3} \\approx 6.67 \\text{ L}$$",
    verify: "15% is much closer to 10% than to 30%, so we need less than the 20 L we started with. $6.67 < 20$, so the size is reasonable.",
  },
  {
    key: "ladder",
    title: "Calculus: Related rates",
    problem:
      "A 10-foot ladder leans against a vertical wall. The bottom of the ladder slides away from the wall at 2 ft/s. How fast is the top of the ladder sliding down the wall when the bottom is 6 feet from the wall?",
    want: "$\\frac{dy}{dt}$ (rate of the top moving down) at the exact instant when $x = 6$ ft.",
    have: [
      "Ladder length: 10 ft (constant).",
      "Snapshot distance: $x = 6$ ft.",
      "Horizontal rate: $\\frac{dx}{dt} = +2$ ft/s.",
      "Geometry relation: $x^2 + y^2 = 10^2$.",
    ],
    plan: "1. Find $y$ at the snapshot $x = 6$. 2. Differentiate $x^2 + y^2 = 100$ implicitly with respect to $t$. 3. Substitute snapshot values and solve for $\\frac{dy}{dt}$.",
    why: "Separating the snapshot value ($x = 6$) from the general relation ($x^2 + y^2 = 100$) stops you plugging constants in before differentiating.",
    execute:
      "$$6^2 + y^2 = 100 \\Rightarrow y = 8$$\n$$2x\\frac{dx}{dt} + 2y\\frac{dy}{dt} = 0 \\Rightarrow 2(6)(2) + 2(8)\\frac{dy}{dt} = 0 \\Rightarrow \\frac{dy}{dt} = -\\frac{24}{16} = -1.5 \\text{ ft/s}$$",
    verify: "The negative sign confirms the height is decreasing (sliding down), and the units match: ft/s.",
  },
];
