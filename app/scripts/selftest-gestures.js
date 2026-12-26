// 脱离摄像头验证手指数规则与阶段状态机的合成关键点自测。
// 用法：打开 Demo 页面后，在控制台粘贴运行（或由 agent-browser eval 注入），返回 JSON 结果。
// 注：合成关键点只验证规则逻辑；真实 MediaPipe 关键点的计数验证见 scripts/probe-analyze.js。
(async function gestureSelfTest() {
  const dbg = window.__xgDebug;
  if (!dbg) return { error: '未找到 __xgDebug（请确认页面已加载最新代码）' };
  const { analyzeHand, GestureEngine } = dbg;
  const ASPECT = 16 / 9;
  const P = (x, y) => ({ x, y, z: 0 });

  /**
   * 生成 21 个 MediaPipe 风格关键点（原始归一化坐标）。
   * 选项：fingers=[食指,中指,无名指,小指] 1=伸直 0=蜷曲；thumbExt 拇指是否伸展；pinch 捏合姿态；dx/dy 整体位移。
   */
  function buildHand(opts) {
    const o = Object.assign({ fingers: [1, 1, 1, 1], thumbExt: true, pinch: false, dx: 0, dy: 0 }, opts || {});
    const pts = new Array(21);
    pts[0] = P(0.5, 0.82);
    if (o.pinch) {
      // 拇指尖与食指尖在 (0.43, 0.63) 附近汇合
      pts[1] = P(0.465, 0.775);
      pts[2] = P(0.44, 0.75);
      pts[3] = P(0.41, 0.69);
      pts[4] = P(0.43, 0.63);
    } else if (o.thumbExt) {
      pts[1] = P(0.47, 0.77);
      pts[2] = P(0.435, 0.74);
      pts[3] = P(0.405, 0.68);
      pts[4] = P(0.385, 0.6);
    } else {
      pts[1] = P(0.485, 0.775);
      pts[2] = P(0.48, 0.75);
      pts[3] = P(0.51, 0.7);
      pts[4] = P(0.55, 0.685);
    }
    const mcpX = [0.46, 0.5, 0.54, 0.58];
    const mcpY = [0.652, 0.64, 0.652, 0.665];
    const baseIdx = [5, 9, 13, 17];
    for (let i = 0; i < 4; i++) {
      const mx = mcpX[i], my = mcpY[i], b = baseIdx[i];
      pts[b] = P(mx, my);
      if (o.pinch && i === 0) {
        // 食指弯回来与拇指尖相接
        pts[b + 1] = P(0.43, 0.585);
        pts[b + 2] = P(0.415, 0.598);
        pts[b + 3] = P(0.432, 0.628);
      } else if (o.fingers[i] === 1) {
        pts[b + 1] = P(mx, my - 0.075);
        pts[b + 2] = P(mx, my - 0.11);
        pts[b + 3] = P(mx + 0.002, my - 0.165);
      } else if (o.fingers[i] === 0.5) {
        // 半握：PIP 处弯折约 70°，指尖斜向外但明显没竖起
        pts[b + 1] = P(mx, my - 0.07);
        pts[b + 2] = P(mx + 0.028, my - 0.08);
        pts[b + 3] = P(mx + 0.061, my - 0.092);
      } else {
        pts[b + 1] = P(mx, my - 0.07);
        pts[b + 2] = P(mx + 0.025, my - 0.04);
        pts[b + 3] = P(mx + 0.03, my - 0.015);
      }
    }
    return pts.map((p) => P(p.x + o.dx, p.y + o.dy));
  }

  const sample = (opts) => analyzeHand(buildHand(opts), null, ASPECT, 'Right', 0.95);

  // ---------- A. 手指计数 / 捏合 / 镜像坐标
  const open5 = sample({ fingers: [1, 1, 1, 1], thumbExt: true });
  const counts = {
    open5: open5.fingers,
    index1: sample({ fingers: [1, 0, 0, 0], thumbExt: false }).fingers,
    three: sample({ fingers: [1, 1, 1, 0], thumbExt: false }).fingers,
    four: sample({ fingers: [1, 1, 1, 1], thumbExt: false }).fingers,
    fist0: sample({ fingers: [0, 0, 0, 0], thumbExt: false }).fingers,
    thumbUp1: sample({ fingers: [0, 0, 0, 0], thumbExt: true }).fingers,
    looseCurl1: sample({ fingers: [1, 0.5, 0.5, 0.5], thumbExt: false }).fingers, // 只竖起 1 指、其余半握仍应 = 1
    looseCurl2: sample({ fingers: [1, 1, 0.5, 0.5], thumbExt: false }).fingers,
    pinchClosed: Number(sample({ pinch: true }).pinchRatio.toFixed(3)),
    pinchCandidatePinch: sample({ pinch: true }).pinchCandidate,
    pinchCandidateOpen: open5.pinchCandidate,
    pinchCandidateFist: sample({ fingers: [0, 0, 0, 0], thumbExt: false }).pinchCandidate,
    pinchRatioOpen: Number(open5.pinchRatio.toFixed(2)),
  };
  const sLeft = sample({ dx: 0.05 }).center.x;
  const sRight = sample({ dx: -0.05 }).center.x;
  const mirrorOk = sLeft < sRight;

  // 固定步长驱动引擎
  function makeRunner(e) {
    let t = 0;
    return {
      run(handsFn, ms, dt = 16) {
        let out = null;
        const events = { years: [], actions: [], releases: [] };
        const n = Math.round(ms / dt);
        for (let i = 0; i < n; i++) {
          const hands = (typeof handsFn === 'function' ? handsFn(i, t) : handsFn) || [];
          out = e.update(dt, { hands, videoAspect: ASPECT }, t);
          t += dt;
          if (out.yearEvent !== null) events.years.push(out.yearEvent);
          if (out.actionEvent) events.actions.push(out.actionEvent);
          if (out.release) events.releases.push({ valid: out.release.valid, vy: Number(out.release.vy.toFixed(2)) });
        }
        return { out, events };
      },
      get t() { return t; },
    };
  }

  // ---------- B. 捏合拾取 → 向下挥动松手投掷 / 原地松手无效
  const e1 = new GestureEngine();
  const r1 = makeRunner(e1);
  e1.enterStage('pickup', 0);
  const pinchStill = [sample({ pinch: true })];
  const b1 = r1.run(pinchStill, 340);
  const pickupStable = b1.out.pinchStable === true && b1.out.pinchProgress === 1;

  e1.enterStage('holding', r1.t);
  r1.run(pinchStill, 300);
  const releaseNoSwing = r1.run([sample({ fingers: [1, 1, 1, 1], thumbExt: true })], 220);
  const noSwingInvalid = releaseNoSwing.events.releases.length === 1 && releaseNoSwing.events.releases[0].valid === false;

  // 重新捏住并向下挥动（0.288s 内手向下移动 0.18 原始归一化高度）再松开
  r1.run(pinchStill, 360);
  r1.run((i) => [sample({ pinch: true, dy: Math.min(0.18, (i / 17) * 0.18) })], 288, 16);
  const afterSwing = r1.run([sample({ fingers: [1, 1, 1, 1], thumbExt: true, dy: 0.18 })], 180);
  const swingValid = afterSwing.events.releases.length === 1 && afterSwing.events.releases[0].valid === true;
  const swingInfo = afterSwing.events.releases[0] || null;

  // 拳头（拇指蜷在拳心、四指全蜷）不应被当成捏合
  const e1f = new GestureEngine();
  const r1f = makeRunner(e1f);
  e1f.enterStage('pickup', 0);
  const fistHold = r1f.run([sample({ fingers: [0, 0, 0, 0], thumbExt: false })], 500);
  const fistNotPickup = fistHold.out.pinchStable === false;

  // 手短暂丢失（200ms）不应触发松手
  const e1b = new GestureEngine();
  const r1b = makeRunner(e1b);
  e1b.enterStage('pickup', 0);
  r1b.run(pinchStill, 340);
  e1b.enterStage('holding', r1b.t);
  r1b.run(pinchStill, 120);
  const lost = r1b.run([], 200);
  const back = r1b.run(pinchStill, 120);
  const lostNoRelease = lost.events.releases.length === 0 && back.events.releases.length === 0 && back.out.pinchStable === true;

  // ---------- C. 成长阶段：布防、1–10 指映射、同手势只触发一次、换手势需重新确认、双手合计
  const e2 = new GestureEngine();
  const r2 = makeRunner(e2);
  e2.enterStage('growth', 0);
  const three = [sample({ fingers: [1, 1, 1, 0], thumbExt: false })];
  const c1 = r2.run(three, 600);
  const notArmedWithHands = c1.events.years.length === 0 && c1.out.armed === false;
  r2.run([], 530);
  const c2 = r2.run(three, 260);
  const c2info = { cand: c2.out.candidateYear, progress: Number(c2.out.candidateProgress.toFixed(2)) };
  const c3 = r2.run(three, 520);
  const year3 = c3.events.years;
  const c4 = r2.run(three, 3200);
  const heldNoRepeat = c4.events.years.length === 0;
  const twoFingers = [sample({ fingers: [1, 1, 0, 0], thumbExt: false })];
  r2.run(twoFingers, 420);
  const c5b = r2.run(twoFingers, 760);
  const year2 = c5b.events.years;

  const twoHands7 = [
    sample({ fingers: [1, 1, 1, 0], thumbExt: false, dx: -0.12 }),
    sample({ fingers: [1, 1, 1, 1], thumbExt: false, dx: 0.16 }),
  ];
  const c6 = r2.run(twoHands7, 1200);
  const year7 = c6.events.years;

  const twoHandsLow = [
    sample({ fingers: [1, 0, 0, 0], thumbExt: false, dx: -0.12 }),
    sample({ fingers: [1, 1, 0, 0], thumbExt: false, dx: 0.16 }),
  ];
  const c7 = r2.run(twoHandsLow, 900);
  const lowSumIgnored = c7.events.years.length === 0 && c7.out.candidateYear === null;

  const twoHands10 = [
    sample({ fingers: [1, 1, 1, 1], thumbExt: true, dx: -0.14 }),
    sample({ fingers: [1, 1, 1, 1], thumbExt: true, dx: 0.16 }),
  ];
  const c8 = r2.run(twoHands10, 800);
  const year10 = c8.events.years;

  e2.enterStage('growth', r2.t);
  const c9 = r2.run([sample({ fingers: [1, 1, 1, 1], thumbExt: false })], 900);
  const stageResetBlocks = c9.events.years.length === 0 && c9.out.armed === false;

  // ---------- D. 最终阶段：布防、张掌舒展、握拳汇聚、树龄事件不产生
  const e3 = new GestureEngine();
  const r3 = makeRunner(e3);
  e3.enterStage('finale', 0);
  const openHand = [sample({ fingers: [1, 1, 1, 1], thumbExt: true })];
  const d1 = r3.run(openHand, 700);
  const finaleNotArmed = d1.events.actions.length === 0 && d1.out.armed === false;
  r3.run([], 530);
  const d2 = r3.run(openHand, 380);
  const d3 = r3.run(openHand, 2200);
  const spreadOnce = d2.events.actions.concat(d3.events.actions);
  const fist = [sample({ fingers: [0, 0, 0, 0], thumbExt: false })];
  const d4 = r3.run(fist, 780);
  const gatherOnce = d4.events.actions;
  const yearEventsInFinale = [d1, d2, d3, d4].reduce((n, r) => n + r.events.years.length, 0);

  // ---------- F. 终章 5 种手势动作识别 + 竖掌挥手切图
  const actHands = {
    gather: [sample({ fingers: [0, 0, 0, 0], thumbExt: false })],
    spread: [sample({ fingers: [1, 1, 1, 1], thumbExt: true })],
    gallery: [sample({ pinch: true, fingers: [0, 1, 1, 1] })],
    victory: [sample({ fingers: [1, 1, 0, 0], thumbExt: false })],
    firework: [sample({ fingers: [1, 0, 0, 0], thumbExt: false })],
  };
  const actResults = {};
  for (const [name, hands] of Object.entries(actHands)) {
    const e = new GestureEngine();
    const r = makeRunner(e);
    e.enterStage('finale', 0);
    r.run([], 530); // 重新布防
    const res = r.run(hands, 420);
    actResults[name] = {
      events: res.events.actions,
      got: res.out.candidateAction,
      fingers: hands[0].fingers,
      pinch: Number(hands[0].pinchRatio.toFixed(2)),
    };
  }
  // 竖掌左右挥手切图：张开手掌从中心向右挥，应只触发一次 right
  const es = new GestureEngine();
  const rs = makeRunner(es);
  es.enterStage('finale', 0);
  rs.run([], 530);
  const swipes = [];
  for (let i = 0; i < 30; i++) {
    const dx = Math.min(0.3, i * 0.02);
    const out = rs.run([sample({ fingers: [1, 1, 1, 1], thumbExt: true, dx: -dx })], 16);
    if (out.out.swipe) swipes.push(out.out.swipe);
  }
  const F_actions = Object.fromEntries(Object.entries(actResults).map(([k, v]) => [k, v.events.includes(k)]));
  const F_swipeRightOnce = swipes.length === 1 && swipes[0] === 'right';

  return {
    F_actResults: actResults,
    F_actions: F_actions,
    F_swipes: swipes,
    F_swipeRightOnce: F_swipeRightOnce,
    A_counts: counts,
    A_mirrorOk: mirrorOk,
    B_pickupStable: pickupStable,
    B_noSwingInvalid: noSwingInvalid,
    B_swingValid: swingValid,
    B_swingInfo: swingInfo,
    B_fistNotPickup: fistNotPickup,
    B_lostNoRelease: lostNoRelease,
    C_notArmedWithHands: notArmedWithHands,
    C_candidateInfo: c2info,
    C_year3: year3,
    C_heldNoRepeat: heldNoRepeat,
    C_year2AfterChange: year2,
    C_year7TwoHands: year7,
    C_lowSumIgnored: lowSumIgnored,
    C_year10TwoHands: year10,
    C_stageResetBlocks: stageResetBlocks,
    D_finaleNotArmed: finaleNotArmed,
    D_spreadOnce: spreadOnce,
    D_gatherOnce: gatherOnce,
    D_yearEventsInFinale: yearEventsInFinale,
  };
})();
