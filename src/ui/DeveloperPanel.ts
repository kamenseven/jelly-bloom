import { DEFAULT_TUNING, type SoftBodyTuning } from '../softbody/SoftBodyConfig';
import type { SoftGameController } from '../game2d/SoftGameController';
import './developerPanel.css';

const HOLD_MS = 3000;
const fields = [
  ['gravity', '重力', 0, 25, 0.1],
  ['pressureAccel', '内压', 0, 6, 0.1],
  ['stretchCompliance', '薄膜拉伸柔度', 0.000005, 0.0002, 0.000001],
  ['bendingCompliance', '薄膜弯曲柔度', 0.00005, 0.002, 0.00001],
  ['areaCompliance', '面积柔度', 0.0000001, 0.00001, 0.0000001],
  ['bodyFriction', '球间摩擦', 0, 6, 0.01],
  ['floorFriction', '地面摩擦', 0, 0.2, 0.01],
  ['sideFriction', '侧壁摩擦', 0, 0.6, 0.01],
  ['contactDamping', '接触阻尼', 0, 0.95, 0.01],
  ['airDamping', '空气阻尼', 0, 0.08, 0.001],
  ['contactMargin', '球间接触间隙', 0.005, 0.08, 0.001],
  ['selfCollisionDistance', '自碰撞距离', 0.005, 0.05, 0.001],
  ['liquidStiffness', '液体弹簧', 0, 100, 1],
  ['liquidDamping', '液体阻尼', 0, 15, 0.1],
  ['liquidInertiaGain', '液体惯性', 0, 1, 0.01],
  ['liquidShapeGain', '液体轮廓耦合', 0, 1, 0.01],
  ['substeps', '每步子步数', 1, 4, 1],
  ['iterations', '约束迭代次数', 2, 12, 1],
  ['maxLaunchSpeed', '发射速度上限', 1, 18, 0.1],
] as const satisfies ReadonlyArray<readonly [keyof SoftBodyTuning | 'maxLaunchSpeed', string, number, number, number]>;

const meanings: Record<(typeof fields)[number][0], string> = {
  gravity: '所有球向下的加速度；越大，下落和堆叠压缩越强。',
  pressureAccel: '球膜向外撑开的压力强度；越大，球越饱满。',
  stretchCompliance: '球膜边长偏离原长的难易程度；越大越容易拉长。',
  bendingCompliance: '球膜改变曲率的难易程度；越大越容易弯曲和压扁。',
  areaCompliance: '球的二维面积偏离原面积的难易程度；越大越容易被压缩。',
  bodyFriction: '球与球接触时的切向摩擦系数；越大，受压贴面越难滑动。',
  floorFriction: '底部接触节点每子步损失的水平速度比例；越大越不容易沿地面滑动。',
  sideFriction: '贴侧壁的节点每 1/120 秒损失的沿墙速度比例；0.12 表示减少 12%。',
  contactDamping: '墙面接触法向速度的衰减强度；越大，撞墙或落地后的回弹越弱。',
  airDamping: '空气阻力强度；越大，飞行和自由滑动时减速越快。',
  contactMargin: '球膜之间的接触间隙；越大越早触发接触，也更难挤进窄缝。',
  selfCollisionDistance: '同一颗球上非相邻膜节点的排斥距离，防止轮廓折叠穿过自身。',
  liquidStiffness: '内部液体偏离球心后的恢复强度；越大，回摆越快。',
  liquidDamping: '内部液体晃动的耗散强度；越大，晃动越快停止。',
  liquidInertiaGain: '急停或碰撞向内部液体传递惯性的强度。',
  liquidShapeGain: '内部液体偏移对外层球膜变形的影响。',
  substeps: '每个固定物理步划分的次数；增加可改善快速碰撞精度，但更耗性能。',
  iterations: '每子步重复求解约束的次数；密集堆叠仍受引擎的性能上限约束。',
  maxLaunchSpeed: '松手发射的初速度上限，也影响瞄准轨迹。',
};

export class DeveloperPanel {
  private readonly trigger = document.querySelector<HTMLElement>('.score-sum')!;
  private readonly panel = document.createElement('aside');
  private readonly status = document.createElement('p');
  private readonly content = document.createElement('div');
  private readonly minimize = document.createElement('button');
  private readonly refresh: (() => void)[] = [];
  private holding: { pointer: number; x: number; y: number; timer: number } | undefined;

  constructor(private readonly game: SoftGameController, private readonly canToggle: () => boolean,
    private readonly markPractice: () => void) {
    this.panel.className = 'developer-panel';
    this.panel.id = 'developerPanel';
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', '开发者模式');
    const heading = document.createElement('h2');
    heading.textContent = '开发者模式';
    const note = document.createElement('p');
    note.textContent = '再次长按「传统分」3 秒关闭。使用工具后，本局不计入纪录。';
    const actions = document.createElement('div');
    actions.className = 'developer-actions';
    this.button(actions, '随机加入 5 颗球', () => {
      if (!this.canToggle()) return;
      this.status.textContent = this.game.insertDeveloperSet()
        ? '已加入五颗随机测试球，本局不计入纪录。'
        : '场内没有足够空间，未加入测试球。';
    });
    this.button(actions, '复制复现数据', () => { void this.copyRepro(); });
    this.button(actions, '恢复默认', () => {
      this.resetTuning();
      this.status.textContent = '已恢复默认参数。';
    });
    const details = document.createElement('details');
    details.open = true;
    const summary = document.createElement('summary');
    summary.textContent = '实时参数';
    details.append(summary);
    for (const [key, name, min, max, step] of fields) {
      const row = document.createElement('label');
      row.className = 'developer-setting';
      const label = document.createElement('span');
      label.textContent = name;
      const input = document.createElement('input');
      input.type = 'number';
      input.name = key;
      Object.assign(input, { min: String(min), max: String(max), step: String(step) });
      const update = () => {
        input.value = String(key === 'maxLaunchSpeed' ? this.game.maxLaunchSpeed : this.game.tuning[key]);
      };
      input.addEventListener('input', () => {
        const v = input.valueAsNumber;
        if (this.panel.hidden || !this.canToggle() || !Number.isFinite(v) || v < min || v > max || input.validity.stepMismatch) return;
        const current = key === 'maxLaunchSpeed' ? this.game.maxLaunchSpeed : this.game.tuning[key];
        if (current === v) return;
        this.markPractice();
        if (key === 'maxLaunchSpeed') this.game.maxLaunchSpeed = v;
        else {
          this.game.tuning[key] = v;
          this.game.world.tuning[key] = v;
        }
        this.status.textContent = '参数已生效，本局不计入纪录。';
      });
      input.addEventListener('change', update);
      this.refresh.push(update);
      const help = document.createElement('small');
      help.id = `developer-help-${key}`;
      help.textContent = `${meanings[key]} 取值范围：${min} 至 ${max}；步长：${step}。`;
      input.setAttribute('aria-describedby', help.id);
      row.append(label, input, help);
      details.append(row);
    }
    this.status.setAttribute('role', 'status');
    this.minimize.type = 'button';
    this.minimize.setAttribute('aria-controls', 'developerContent');
    this.minimize.addEventListener('click', () => this.setMinimized(!this.content.hidden));
    const header = document.createElement('header');
    header.className = 'developer-header';
    header.append(heading, this.minimize);
    this.content.id = 'developerContent';
    this.content.append(note, actions, this.status, details);
    this.panel.append(header, this.content);
    this.setMinimized(false);
    this.trigger.closest('.shell')!.append(this.panel);
    this.trigger.classList.add('developer-trigger');
    this.trigger.addEventListener('contextmenu', (event) => event.preventDefault());
    this.trigger.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || this.holding || !this.canToggle()) return;
      this.trigger.setPointerCapture(event.pointerId);
      this.trigger.classList.add('is-holding');
      this.holding = { pointer: event.pointerId, x: event.clientX, y: event.clientY, timer: window.setTimeout(() => {
        this.cancelHold();
        if (!this.canToggle()) return;
        if (this.panel.hidden) {
          this.refresh.forEach((update) => update());
          this.status.textContent = '';
          this.setMinimized(false);
          this.panel.hidden = false;
          this.trigger.classList.add('developer-active');
        } else this.close();
      }, HOLD_MS) };
    });
    this.trigger.addEventListener('pointermove', (event) => {
      const hold = this.holding;
      if (hold?.pointer === event.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 12) this.cancelHold();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.trigger.addEventListener(type, (event) => {
        if (event.pointerId === this.holding?.pointer) this.cancelHold();
      });
    }
    window.addEventListener('blur', () => this.cancelHold());
  }

  cancelGesture(): void {
    this.cancelHold();
  }

  close(): void {
    this.cancelHold();
    if (this.panel.hidden) return;
    this.panel.hidden = true;
    this.trigger.classList.remove('developer-active');
    this.resetTuning();
  }

  private setMinimized(minimized: boolean): void {
    this.content.hidden = minimized;
    this.panel.classList.toggle('is-minimized', minimized);
    this.minimize.textContent = minimized ? '展开' : '收起';
    this.minimize.setAttribute('aria-expanded', String(!minimized));
    this.panel.scrollTop = 0;
  }

  private async copyRepro(): Promise<void> {
    this.panel.querySelector('.developer-snapshot')?.remove();
    const json = JSON.stringify(this.game.captureRepro());
    try {
      await navigator.clipboard.writeText(json);
      this.status.textContent = '已复制复现数据，可以直接粘贴发给我。';
    } catch {
      const text = document.createElement('textarea');
      text.className = 'developer-snapshot';
      text.readOnly = true;
      text.value = json;
      text.setAttribute('aria-label', '复现数据 JSON');
      this.status.after(text);
      text.focus();
      text.select();
      text.setSelectionRange(0, json.length);
      this.status.textContent = '无法自动写入剪贴板，请复制下面已选中的 JSON。';
    }
  }

  private resetTuning(): void {
    Object.assign(this.game.tuning, DEFAULT_TUNING);
    Object.assign(this.game.world.tuning, DEFAULT_TUNING);
    this.game.maxLaunchSpeed = 8.5;
    this.refresh.forEach((update) => update());
  }

  private cancelHold(): void {
    const hold = this.holding;
    if (!hold) return;
    this.holding = undefined;
    window.clearTimeout(hold.timer);
    this.trigger.classList.remove('is-holding');
    if (this.trigger.hasPointerCapture(hold.pointer)) this.trigger.releasePointerCapture(hold.pointer);
  }

  private button(parent: HTMLElement, text: string, action: () => void): void {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', action);
    parent.append(button);
  }
}
