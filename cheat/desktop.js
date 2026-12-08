/**
 * cheat.js —— RPG Maker MV/MZ 运行时修改器【页面载荷】
 *
 * 由 inject.js 以 <script> 的形式注入到「游戏页面」内部执行，
 * 所以这里的 window 就是游戏窗口，$gameParty / $gameMap 可直接访问。
 *
 * 【界面】注入成功后会在游戏画面右上角出现一个可拖拽的圆形悬浮球
 * （每次启动都回右上角，拖动只在本次会话内有效），
 * 点击展开功能面板：数值修改 / 一键拉满 / 事件雷达 / 穿墙 / 地图传送 / 战胜 / 战败 /
 * 敌方生命清零 / 我方生命清零 / 一击必杀 / 屏蔽战斗 / 回到主界面。
 *
 * 【控制台 API】也可在 F12 控制台直接调用：
 *   cheatSetHp(9999) / cheatSetMp(9999) / cheatSetAtk(9999) / cheatSetGold(999999)
 *   cheatHightlightEventPos()  开启地图事件雷达
 *   cheatStopRadar()           关闭雷达
 *   cheatSetNoclip(true)       开启/关闭穿墙（无视地形障碍）
 *   cheatIsNoclipOn()          穿墙是否开启
 *   cheatTeleport(mapId, x, y) 传送到指定地图坐标
 *   cheatBattleVictory()       战斗中调用游戏函数立即胜利
 *   cheatBattleDefeat()        战斗中调用游戏函数立即失败
 *   cheatZeroEnemyHp()         直接把敌方生命设为 0
 *   cheatZeroPartyHp()         直接把我方生命设为 0
 *   cheatSetOneHitKill(true)   一击必杀（不改攻击力）
 *   cheatSetBlockBattle(true)  屏蔽战斗（不进入战斗场景）
 *   cheatInBattle()            当前是否在战斗中
 *   cheatExitGame()            结束游戏返回主界面
 *   cheatHelp()                打印可用指令
 */
(function () {
    'use strict';

    var VERSION = 8;

    // 已安装且版本一致则跳过（防止重复注入产生多个雷达循环 / 多个悬浮球）
    if (window.__CHEAT_READY === VERSION) return;

    // 设置里可以关掉功能球：底层控制台 API 仍保留，只是不挂界面
    var UI_ENABLED = window.__RPG_CHEAT_UI__ !== false;

    // =====================================================================
    // 一、反检测补丁（必须跑在游戏页面里才有效，放菜单页会随导航失效）
    // =====================================================================

    // 1. 阉割 process.exit，游戏检测到“异常”时无法自杀
    try {
        if (window.process && typeof window.process.exit === 'function') {
            window.process.exit = function () { };
        }
    } catch (e) { }

    // 2. 丢弃 devtools-opened / devtools-closed 监听（这类监听通常直接绑定退出）
    try {
        if (window.nw && window.nw.Window && typeof window.nw.Window.get === 'function') {
            var nwWin = window.nw.Window.get();
            var originalOn = nwWin.on;
            if (originalOn && !nwWin.__cheatOnPatched) {
                nwWin.on = function (event) {
                    if (event === 'devtools-opened' || event === 'devtools-closed') {
                        return nwWin;
                    }
                    return originalOn.apply(this, arguments);
                };
                nwWin.__cheatOnPatched = true;
            }
        }
    } catch (e) { }

    // 3. 阻断页面层对 F12 的按键监听（devtools 本身仍由浏览器打开）
    try {
        window.addEventListener('keydown', function (e) {
            if (e.keyCode === 123) { // F12
                e.stopImmediatePropagation();
            }
        }, true);
    } catch (e) { }

    // 4. 隐藏游戏页面的滚动条（只改外观，不影响滚动能力）
    try {
        var scrollStyle = document.createElement('style');
        scrollStyle.setAttribute('data-rpg-cheat-style', '1');
        scrollStyle.textContent =
            '::-webkit-scrollbar{width:0 !important;height:0 !important;display:none !important;}' +
            'html,body{scrollbar-width:none !important;-ms-overflow-style:none !important;}';
        (document.head || document.documentElement).appendChild(scrollStyle);
    } catch (e) { }

    // 5. 屏蔽游戏页面的右键菜单（避免误触系统菜单打断游戏）
    try {
        document.addEventListener('contextmenu', function (e) {
            e.preventDefault();
            e.stopPropagation();
        }, true);
    } catch (e) { }

    // =====================================================================
    // 二、数值修改核心
    // =====================================================================

    function getParty() {
        return window.$gameParty || null;
    }

    function toNumber(value) {
        var num = Number(value);
        return isNaN(num) ? null : num;
    }

    function report(msg) {
        console.log('%c[Cheat] ' + msg, 'color:#4fc3f7;font-weight:bold');
    }

    /**
     * 设置全员某项基础能力值（清零该项加成，保证结果等于目标值）
     * @param {number} paramId 0=HP 1=MP 2=ATK
     * @param {*} value
     * @param {string} label 用于提示
     * @returns {{ok:boolean, msg:string}}
     */
    function setParamAll(paramId, value, label) {
        var party = getParty();
        if (!party) return { ok: false, msg: '还没进入游戏，请先加载存档并进入地图' };

        var num = toNumber(value);
        if (num === null) return { ok: false, msg: '请输入有效数字' };

        party.members().forEach(function (actor) {
            if (actor._paramPlus) actor._paramPlus[paramId] = 0;
            if (typeof actor.addParam === 'function') actor.addParam(paramId, num);
            if (paramId === 0 && typeof actor.setHp === 'function') actor.setHp(num);
            if (paramId === 1 && typeof actor.setMp === 'function') actor.setMp(num);
        });

        report(label + ' = ' + num);
        return { ok: true, msg: '已设置' + label + ' = ' + num + '（' + party.members().length + ' 名角色）' };
    }

    function setGold(value) {
        var party = getParty();
        if (!party) return { ok: false, msg: '还没进入游戏，请先加载存档并进入地图' };

        var num = toNumber(value);
        if (num === null) return { ok: false, msg: '请输入有效数字' };

        party.gainGold(num - party.gold()); // 差额补足，避免正负号判断差异
        report('金币 = ' + party.gold());
        return { ok: true, msg: '已设置金币 = ' + party.gold() };
    }

    /**
     * 回满：把当前值补到角色上限；本来就超过上限的，直接压回正常上限
     * @param {number} paramId 0=HP 1=MP
     * @param {string} label
     * @returns {{ok:boolean, msg:string}}
     */
    function fillToMax(paramId, label) {
        var party = getParty();
        if (!party) return { ok: false, msg: '还没进入游戏，请先加载存档并进入地图' };

        var maxFn = paramId === 0 ? 'mhp' : 'mmp';
        var curFn = paramId === 0 ? 'hp' : 'mp';
        var setFn = paramId === 0 ? 'setHp' : 'setMp';

        var applied = 0;
        var capped = 0;
        var firstMax = null;

        party.members().forEach(function (actor) {
            if (!actor) return;

            var max = (typeof actor[maxFn] === 'function') ? Number(actor[maxFn]()) : NaN;
            if (!isFinite(max) || max <= 0) {
                max = (typeof actor.param === 'function') ? Number(actor.param(paramId)) : NaN;
            }
            if (!isFinite(max) || max <= 0) return;
            if (firstMax === null) firstMax = max;

            // 当前值已经超过上限的，记一笔，下面统一压回上限
            var cur = (typeof actor[curFn] === 'function') ? Number(actor[curFn]()) : 0;
            if (cur > max) capped++;

            if (typeof actor[setFn] === 'function') actor[setFn](max);
            applied++;
        });

        if (!applied) return { ok: false, msg: '未取到' + label + '上限，无法回满' };

        report(label + ' 回满至上限 ' + firstMax + (capped ? '（' + capped + ' 名角色超过上限已重置）' : ''));
        return {
            ok: true,
            msg: '已回满' + label + '（上限 ' + firstMax + '）' +
                (capped ? '，' + capped + ' 名角色超过上限已重置' : '')
        };
    }

    // 控制台 API
    window.cheatSetHp = function (v) { return setParamAll(0, v, '全员生命').msg; };
    window.cheatSetMp = function (v) { return setParamAll(1, v, '全员魔法').msg; };
    window.cheatSetAtk = function (v) { return setParamAll(2, v, '全员攻击力').msg; };
    window.cheatSetGold = function (v) { return setGold(v).msg; };
    window.cheatFillHp = function () { return fillToMax(0, '全员生命').msg; };
    window.cheatFillMp = function () { return fillToMax(1, '全员魔法').msg; };

    // =====================================================================
    // 三、地图事件雷达
    // =====================================================================

    var radar = { overlay: null, rafId: null, lastMapId: null, running: false };
    var TRIGGER_NAMES = ['调查', '触碰', '事件触碰', '自动', '并行'];

    function stopRadar() {
        radar.running = false;
        if (radar.rafId !== null) {
            cancelAnimationFrame(radar.rafId);
            radar.rafId = null;
        }
        if (radar.overlay && radar.overlay.parentNode) {
            radar.overlay.parentNode.removeChild(radar.overlay);
        }
        radar.overlay = null;
        radar.lastMapId = null;
    }

    function ensureOverlay() {
        if (radar.overlay && radar.overlay.parentNode === document.body) return radar.overlay;
        var old = document.getElementById('rpg-dynamic-overlay');
        if (old) old.remove();

        var overlay = document.createElement('div');
        overlay.id = 'rpg-dynamic-overlay';
        overlay.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;' +
            'z-index:99999;pointer-events:none;overflow:hidden;';
        document.body.appendChild(overlay);
        radar.overlay = overlay;
        return overlay;
    }

    function drawRadarFrame() {
        if (!radar.running) return;

        var overlay = radar.overlay;
        if (!overlay || !overlay.parentNode) {
            radar.running = false;
            return;
        }
        overlay.innerHTML = '';

        try {
            var gmap = window.$gameMap;
            var canvas = document.getElementById('gameCanvas') || document.querySelector('canvas');
            if (!gmap || !canvas || typeof gmap.data !== 'function' || !gmap.data()) {
                radar.rafId = requestAnimationFrame(drawRadarFrame);
                return;
            }

            var mapId = gmap.mapId();
            var displayX = gmap.displayX();
            var displayY = gmap.displayY();
            if (radar.lastMapId !== mapId) {
                radar.lastMapId = mapId;
                console.log('%c[雷达] 已同步地图 ID: ' + mapId, 'color:#00ffff');
            }

            var tw = gmap.tileWidth ? gmap.tileWidth() : 48;
            var th = gmap.tileHeight ? gmap.tileHeight() : 48;
            var boxW = (window.Graphics && (Graphics.boxWidth || Graphics.width)) || 816;
            var boxH = (window.Graphics && (Graphics.boxHeight || Graphics.height)) || 624;

            var rect = canvas.getBoundingClientRect();
            var scaleX = rect.width / boxW;
            var scaleY = rect.height / boxH;

            var events = typeof gmap.events === 'function' ? gmap.events() : (gmap._events || []);
            var maxX = canvas.width / tw + 1;
            var maxY = canvas.height / th + 1;

            events.forEach(function (ev) {
                if (!ev) return;

                var raw = typeof ev.event === 'function' ? ev.event() : ev;
                if (!raw || !raw.pages || raw.pages.length === 0) return;

                var page = (ev._pageIndex !== undefined && ev._pageIndex >= 0)
                    ? raw.pages[ev._pageIndex]
                    : raw.pages[0];

                if (page && page.list && page.list.length <= 1 && !page.characterName && !page.tileId) return;

                var screenX = ev.x - displayX;
                var screenY = ev.y - displayY;
                if (screenX < -1 || screenX > maxX || screenY < -1 || screenY > maxY) return;

                var box = document.createElement('div');
                box.style.cssText = 'position:absolute;box-sizing:border-box;' +
                    'left:' + (rect.left + screenX * tw * scaleX) + 'px;' +
                    'top:' + (rect.top + screenY * th * scaleY) + 'px;' +
                    'width:' + (tw * scaleX) + 'px;' +
                    'height:' + (th * scaleY) + 'px;' +
                    'border:2px solid #00ffff;' +
                    'box-shadow:0 0 8px #00ffff, inset 0 0 6px rgba(0,255,255,0.3);' +
                    'background:rgba(0,255,255,0.1);';

                var label = document.createElement('div');
                label.innerText = (raw.name || ('EV' + raw.id)) + '\n[' + ev.x + ',' + ev.y + '] (' +
                    (TRIGGER_NAMES[page ? page.trigger : 0] || '未知') + ')';
                label.style.cssText = 'position:absolute;top:-' + (th * scaleY * 0.8) + 'px;left:50%;' +
                    'transform:translateX(-50%);background:rgba(0,0,0,0.8);color:#fff;' +
                    'font:10px/1.3 monospace;padding:1px 4px;border-radius:3px;' +
                    'border:1px solid #00ffff;white-space:pre;text-align:center;';

                box.appendChild(label);
                overlay.appendChild(box);
            });
        } catch (e) {
            // 地图重载瞬间的偶发 null，忽略并继续
        }

        radar.rafId = requestAnimationFrame(drawRadarFrame);
    }

    function startRadar() {
        stopRadar();
        ensureOverlay();
        radar.running = true;
        radar.rafId = requestAnimationFrame(drawRadarFrame);
    }

    window.cheatHightlightEventPos = function () {
        startRadar();
        report('地图事件雷达已开启（再次调用会重置）');
        return '雷达已开启';
    };
    window.cheatStopRadar = function () {
        stopRadar();
        return '雷达已关闭';
    };
    window.cheatIsRadarOn = function () { return radar.running; };

    // =====================================================================
    // 四、战斗控制（仅在战斗进行中可用）
    // =====================================================================

    /**
     * 当前是否正处于战斗中
     * 判据：当前场景是 Scene_Battle，且战斗尚未结束
     */
    function inBattle() {
        try {
            var sm = window.SceneManager;
            var scene = sm && sm._scene;
            if (!scene) return false;

            var name = scene.constructor && scene.constructor.name;
            if (name !== 'Scene_Battle') return false;

            var bm = window.BattleManager;
            if (bm && typeof bm.isBattleEnd === 'function' && bm.isBattleEnd()) return false;

            return true;
        } catch (e) {
            return false;
        }
    }

    /** 直接把敌方全体生命设为 0，不调用任何结算函数 */
    function zeroEnemyHp() {
        var troop = window.$gameTroop;
        if (!troop || typeof troop.members !== 'function') return false;
        var changed = 0;
        troop.members().forEach(function (enemy) {
            if (!enemy) return;
            try {
                if (typeof enemy.setHp === 'function') { enemy.setHp(0); changed++; }
            } catch (e) { }
        });
        return changed > 0;
    }

    /** 直接把我方全员生命设为 0，不调用任何结算函数 */
    function zeroPartyHp() {
        var party = getParty();
        if (!party) return false;
        var changed = 0;
        party.members().forEach(function (actor) {
            if (!actor) return;
            try {
                if (typeof actor.setHp === 'function') { actor.setHp(0); changed++; }
            } catch (e) { }
        });
        return changed > 0;
    }

    /** 战胜：调用游戏自身的胜利结算 */
    function forceVictory() {
        if (!inBattle()) return { ok: false, msg: '当前不在战斗中，无法使用' };
        var bm = window.BattleManager;
        if (!bm || typeof bm.processVictory !== 'function') {
            return { ok: false, msg: '该游戏不支持 processVictory' };
        }
        try {
            bm.processVictory();
            report('战斗：调用 processVictory');
            return { ok: true, msg: '已触发快速胜利' };
        } catch (e) {
            return { ok: false, msg: '调用胜利函数失败：' + e.message };
        }
    }

    /** 战败：调用游戏自身的失败结算 */
    function forceDefeat() {
        if (!inBattle()) return { ok: false, msg: '当前不在战斗中，无法使用' };
        var bm = window.BattleManager;
        if (!bm || typeof bm.processDefeat !== 'function') {
            return { ok: false, msg: '该游戏不支持 processDefeat' };
        }
        try {
            bm.processDefeat();
            report('战斗：调用 processDefeat');
            return { ok: true, msg: '已触发快速失败' };
        } catch (e) {
            return { ok: false, msg: '调用失败函数失败：' + e.message };
        }
    }

    window.cheatBattleVictory = function () { return forceVictory().msg; };
    window.cheatBattleDefeat = function () { return forceDefeat().msg; };
    window.cheatZeroEnemyHp = function () {
        return zeroEnemyHp() ? '已把敌方生命设为 0' : '未能清空敌方生命';
    };
    window.cheatZeroPartyHp = function () {
        return zeroPartyHp() ? '已把我方生命设为 0' : '未能清空我方生命';
    };
    window.cheatInBattle = inBattle;

    // =====================================================================
    // 五·补、一击必杀 / 屏蔽战斗
    //  一击必杀：只在玩家攻击命中后把目标生命清零，不改攻击力等任何数值
    //  屏蔽战斗：拦截进入 Scene_Battle 的场景切换，怪物碰面也不会开战
    // =====================================================================

    var oneHitKill = false;
    var oneHitPatched = false;

    function installOneHitPatch() {
        if (oneHitPatched) return true;
        var GA = window.Game_Action;
        if (!GA || !GA.prototype || typeof GA.prototype.apply !== 'function') return false;
        oneHitPatched = true;

        var originalApply = GA.prototype.apply;
        GA.prototype.apply = function (target) {
            var result = originalApply.apply(this, arguments);
            if (!oneHitKill) return result;
            try {
                var subject = this.subject;
                var isActorAttack = subject && typeof subject.isActor === 'function' && subject.isActor();
                var isEnemyTarget = target && typeof target.isEnemy === 'function' && target.isEnemy();
                if (isActorAttack && isEnemyTarget && typeof target.setHp === 'function') {
                    target.setHp(0);
                }
            } catch (e) { }
            return result;
        };
        return true;
    }

    (function watchOneHit() {
        var start = Date.now();
        (function tick() {
            if (installOneHitPatch() || Date.now() - start > 30000) return;
            setTimeout(tick, 100);
        })();
    })();

    function setOneHitKill(on) {
        oneHitKill = !!on;
        installOneHitPatch();
        report('一击必杀已' + (oneHitKill ? '开启' : '关闭'));
        return oneHitKill;
    }

    var blockBattle = false;
    var battleBlockPatched = false;

    function installBattleBlockPatch() {
        if (battleBlockPatched) return true;
        var SM = window.SceneManager;
        if (!SM || typeof SM.goto !== 'function') return false;
        battleBlockPatched = true;

        var originalGoto = SM.goto;
        var originalPush = SM.push;

        function isBattle(sceneClass) {
            return blockBattle && !!window.Scene_Battle && sceneClass === window.Scene_Battle;
        }

        function cancelBattle() {
            try {
                if (window.BattleManager && typeof window.BattleManager.abort === 'function') {
                    window.BattleManager.abort();
                }
            } catch (e) { }
        }

        SM.goto = function (sceneClass) {
            if (isBattle(sceneClass)) {
                cancelBattle();
                return;
            }
            return originalGoto.apply(this, arguments);
        };

        if (typeof originalPush === 'function') {
            SM.push = function (sceneClass) {
                if (isBattle(sceneClass)) {
                    cancelBattle();
                    return;
                }
                return originalPush.apply(this, arguments);
            };
        }
        return true;
    }

    (function watchBattleBlock() {
        var start = Date.now();
        (function tick() {
            if (installBattleBlockPatch() || Date.now() - start > 30000) return;
            setTimeout(tick, 100);
        })();
    })();

    function setBlockBattle(on) {
        blockBattle = !!on;
        installBattleBlockPatch();
        report('屏蔽战斗已' + (blockBattle ? '开启' : '关闭'));
        return blockBattle;
    }

    window.cheatSetOneHitKill = setOneHitKill;
    window.cheatIsOneHitKillOn = function () { return oneHitKill; };
    window.cheatSetBlockBattle = setBlockBattle;
    window.cheatIsBlockBattleOn = function () { return blockBattle; };

    // =====================================================================
    // 五、穿墙：只放开玩家的地形判定，不影响 NPC / 事件的碰撞
    // =====================================================================

    var noclipOn = false;
    var noclipPatched = false;

    function installNoclipPatch() {
        if (noclipPatched) return true;
        var GP = window.Game_Player;
        var GCB = window.Game_CharacterBase;
        if (!GP || !GP.prototype || !GCB || !GCB.prototype) return false;
        noclipPatched = true;

        var origMapPassable = GCB.prototype.isMapPassable;
        if (typeof origMapPassable === 'function') {
            GCB.prototype.isMapPassable = function () {
                if (noclipOn && window.$gamePlayer === this) return true;
                return origMapPassable.apply(this, arguments);
            };
        }

        // 部分魔改版还会用 tileId 做碰撞判定，这里一并放行玩家
        var tileOwner = (typeof GP.prototype.isCollidedWithTiles === 'function') ? GP : GCB;
        var origTileCollision = tileOwner.prototype.isCollidedWithTiles;
        if (typeof origTileCollision === 'function') {
            tileOwner.prototype.isCollidedWithTiles = function () {
                if (noclipOn && window.$gamePlayer === this) return false;
                return origTileCollision.apply(this, arguments);
            };
        }
        return true;
    }

    // 引擎脚本晚于本载荷执行，轮询等 Game_Player 出现后打补丁（幂等）
    (function watchNoclip() {
        var start = Date.now();
        (function tick() {
            if (installNoclipPatch() || Date.now() - start > 30000) return;
            setTimeout(tick, 100);
        })();
    })();

    function setNoclip(on) {
        noclipOn = !!on;
        installNoclipPatch();
        report('穿墙已' + (noclipOn ? '开启' : '关闭'));
        return noclipOn;
    }

    window.cheatSetNoclip = setNoclip;
    window.cheatIsNoclipOn = function () { return noclipOn; };

    // =====================================================================
    // 六、地图传送
    // 输入内容只在当前游戏页面内保留（每个游戏各自记住上次输入），
    // 不做任何磁盘持久化，游戏关闭后自然遗忘。
    // =====================================================================

    var teleportDraft = { mapId: '', x: '', y: '' };

    function paddedMapId(id) {
        var s = String(id);
        while (s.length < 3) s = '0' + s;
        return s;
    }

    /** true=存在 false=不存在 null=无法用文件判断（交给引擎探测） */
    function mapFileExists(mapId) {
        try {
            // 只有 file://（桌面端 iframe）才信任 cwd 就是游戏目录
            if (location.protocol === 'file:' && typeof window.require === 'function' &&
                window.process && window.process.cwd) {
                var fs = window.require('fs');
                var dataDir = window.process.cwd().replace(/[\\/]+$/, '') + '/data';
                var file = dataDir + '/Map' + paddedMapId(mapId) + '.json';
                if (fs.existsSync(file)) return true;
                // 部分魔改版把 data 放进 www 子目录
                var wwwFile = window.process.cwd().replace(/[\\/]+$/, '') + '/www/data/Map' +
                    paddedMapId(mapId) + '.json';
                return fs.existsSync(wwwFile) ? true : false;
            }
        } catch (e) { }
        return null;
    }

    /** 无 Node 文件能力时，用引擎的 DataManager 异步探测，结束后恢复当前地图数据 */
    function checkMapByEngine(mapId, callback) {
        var dm = window.DataManager;
        if (!dm || typeof dm.loadMapData !== 'function') { callback(false); return; }

        var gmap = window.$gameMap;
        var current = (gmap && typeof gmap.mapId === 'function') ? gmap.mapId() : null;
        var finished = false;
        var timer = null;

        function done(ok) {
            if (finished) return;
            finished = true;
            if (timer) clearTimeout(timer);
            if (current !== null && current !== mapId) {
                try { dm.loadMapData(current); } catch (e) { }
            }
            callback(ok);
        }

        try {
            dm.loadMapData(mapId);
        } catch (e) {
            done(false);
            return;
        }

        var deadline = Date.now() + 2500;
        (function poll() {
            var loaded = false;
            try {
                loaded = (typeof dm.isMapLoaded === 'function')
                    ? !!dm.isMapLoaded() : !!window.$dataMap;
            } catch (e) { }
            if (loaded) { done(true); return; }
            if (Date.now() > deadline) { done(false); return; }
            timer = setTimeout(poll, 30);
        })();
    }

    function doTeleport(mapId, x, y) {
        var player = window.$gamePlayer;
        if (!player || typeof player.reserveTransfer !== 'function') return false;
        try {
            // reserveTransfer 只登记目标，下一帧由 Scene_Map 完成切换
            player.reserveTransfer(mapId, x, y, player.direction ? player.direction() : 2, 0);
            report('传送到地图 ' + mapId + ' (' + x + ',' + y + ')');
            return true;
        } catch (e) {
            console.error('[Cheat] 传送失败', e);
            return false;
        }
    }

    function teleportTo(mapId, x, y, callback) {
        var id = toNumber(mapId);
        var px = toNumber(x);
        var py = toNumber(y);

        if (id === null || id <= 0 || Math.floor(id) !== id) {
            return { ok: false, msg: '请输入有效的地图 ID' };
        }
        if (px === null || py === null) {
            return { ok: false, msg: '请输入有效的 X / Y 坐标' };
        }
        if (!window.$gameMap || !window.$gamePlayer) {
            return { ok: false, msg: '还没进入游戏地图，无法传送' };
        }

        var exists = mapFileExists(id);
        if (exists === false) return { ok: false, msg: '地图 ' + id + ' 不存在' };
        if (exists === true) {
            return doTeleport(id, px, py)
                ? { ok: true, msg: '已传送到地图 ' + id + ' (' + px + ',' + py + ')' }
                : { ok: false, msg: '传送失败，请确认已在地图中' };
        }

        // 无法读取地图文件时交给引擎探测（异步）
        checkMapByEngine(id, function (ok) {
            if (ok) doTeleport(id, px, py);
            if (typeof callback === 'function') {
                callback(ok
                    ? '已传送到地图 ' + id + ' (' + px + ',' + py + ')'
                    : '地图 ' + id + ' 不存在');
            }
        });
        return { ok: true, msg: '正在确认地图 ' + id + '…' };
    }

    window.cheatTeleport = function (mapId, x, y) {
        return teleportTo(mapId, x, y, function (msg) { report(msg); }).msg;
    };

    // =====================================================================
    // 七、悬浮球 + 功能面板
    // =====================================================================

    var UI_ID = 'rpg-cheat-host';
    var BALL_SIZE = 64;
    var PANEL_WIDTH = 340;

    var ui = {
        host: null, btn: null, panel: null, tip: null, radarBtn: null,
        noclipBtn: null, winBtn: null, loseBtn: null, zeroEnemyBtn: null, zeroPartyBtn: null,
        oneHitBtn: null, blockBattleBtn: null, teleportBtn: null,
        teleportBox: null, tpMap: null, tpX: null, tpY: null, tpTip: null,
        open: false, battleTimer: null
    };

    function clamp(v, min, max) {
        return Math.min(Math.max(v, min), max);
    }

    function placeBall(left, top) {
        var maxLeft = window.innerWidth - BALL_SIZE - 4;
        var maxTop = window.innerHeight - BALL_SIZE - 4;
        left = clamp(left, 4, Math.max(4, maxLeft));
        top = clamp(top, 4, Math.max(4, maxTop));
        ui.host.style.left = left + 'px';
        ui.host.style.top = top + 'px';
    }

    function placePanel() {
        if (!ui.open) return;
        var r = ui.host.getBoundingClientRect();
        var ph = ui.panel.offsetHeight || 300;

        var left = r.left - PANEL_WIDTH - 12;          // 默认放左侧
        if (left < 8) left = r.right + 12;             // 左边放不下就放右侧
        left = clamp(left, 8, Math.max(8, window.innerWidth - PANEL_WIDTH - 8));

        var top = clamp(r.top, 8, Math.max(8, window.innerHeight - ph - 8));

        ui.panel.style.left = left + 'px';
        ui.panel.style.top = top + 'px';
    }

    function setTip(msg, isError) {
        if (!ui.tip) return;
        ui.tip.innerText = msg;
        ui.tip.style.color = isError ? '#ff8a80' : '#8ce99a';
    }

    function refreshBattleButtons() {
        if (!ui.winBtn || !ui.loseBtn) return;
        var on = inBattle();
        ui.winBtn.disabled = !on;
        ui.loseBtn.disabled = !on;
    }

    function togglePanel(force) {
        ui.open = (typeof force === 'boolean') ? force : !ui.open;
        ui.panel.style.display = ui.open ? 'block' : 'none';
        ui.btn.classList.toggle('active', ui.open);

        if (ui.open) {
            placePanel();
            if (window.cheatIsRadarOn()) ui.radarBtn.innerText = '事件雷达：开';
            if (ui.noclipBtn) {
                var noclipOn = window.cheatIsNoclipOn();
                ui.noclipBtn.innerText = '穿墙：' + (noclipOn ? '开' : '关');
                ui.noclipBtn.classList.toggle('on', noclipOn);
            }
            if (ui.oneHitBtn) {
                var hitOn = window.cheatIsOneHitKillOn();
                ui.oneHitBtn.innerText = '一击必杀：' + (hitOn ? '开' : '关');
                ui.oneHitBtn.classList.toggle('on', hitOn);
            }
            if (ui.blockBattleBtn) {
                var blockOn = window.cheatIsBlockBattleOn();
                ui.blockBattleBtn.innerText = '屏蔽战斗：' + (blockOn ? '开' : '关');
                ui.blockBattleBtn.classList.toggle('on', blockOn);
            }
            refreshBattleButtons();
            // 战斗状态会变（遇敌 / 结束），面板开着时持续刷新按钮可用性
            if (!ui.battleTimer) {
                ui.battleTimer = setInterval(refreshBattleButtons, 500);
            }
        } else if (ui.battleTimer) {
            clearInterval(ui.battleTimer);
            ui.battleTimer = null;
        }
    }

    /** 输入框留空时直接采用灰色的 placeholder 默认值，并回填到输入框 */
    function valueOrDefault(inputEl) {
        if (inputEl.value !== '' && inputEl.value !== null) return inputEl.value;
        var def = inputEl.getAttribute('placeholder') || '';
        inputEl.value = def;
        return def;
    }

    function applyParam(paramId, inputEl, label) {
        var res = setParamAll(paramId, valueOrDefault(inputEl), label);
        setTip(res.msg, !res.ok);
    }

    function saveTeleportDraft() {
        if (!ui.tpMap) return;
        teleportDraft.mapId = ui.tpMap.value;
        teleportDraft.x = ui.tpX.value;
        teleportDraft.y = ui.tpY.value;
    }

    function openTeleport() {
        ui.tpMap.value = teleportDraft.mapId;
        ui.tpX.value = teleportDraft.x;
        ui.tpY.value = teleportDraft.y;
        ui.tpTip.innerText = '';
        ui.teleportBox.style.display = 'block';
    }

    function closeTeleport() {
        saveTeleportDraft();
        ui.teleportBox.style.display = 'none';
    }

    function teleportFromDialog() {
        saveTeleportDraft();
        function show(msg) {
            ui.tpTip.innerText = msg;
            ui.tpTip.style.color = /不存在|失败|请输入|无法/.test(msg) ? '#ff8a80' : '#8ce99a';
        }
        var res = teleportTo(ui.tpMap.value, ui.tpX.value, ui.tpY.value, show);
        show(res.msg);
        if (res.ok) setTip(res.msg, false);
    }

    function exitToMenu() {
        try {
            if (window.parent && typeof window.parent.__rpgExitGame === 'function') {
                window.parent.__rpgExitGame();
                return;
            }
        } catch (e) { }
        try {
            if (typeof window.__rpgExitGame === 'function') {
                window.__rpgExitGame();
                return;
            }
        } catch (e) { }
        setTip('当前环境不支持返回主界面，请关闭游戏窗口', true);
    }

    function buildUI() {
        if (document.getElementById(UI_ID)) return;

        // 文档级 !important：游戏/插件的 CSS 也压不住作弊球
        try {
            if (!document.getElementById('rpg-cheat-style')) {
                var zfix = document.createElement('style');
                zfix.id = 'rpg-cheat-style';
                zfix.textContent = '#' + UI_ID + '{position:fixed !important;z-index:2147483647 !important;}';
                (document.head || document.documentElement).appendChild(zfix);
            }
        } catch (e) { }

        var host = document.createElement('div');
        host.id = UI_ID;
        host.style.cssText = 'position:fixed;width:' + BALL_SIZE + 'px;height:' + BALL_SIZE + 'px;' +
            'z-index:2147483647;left:0;top:0;';

        // 用 Shadow DOM 隔离，避免与游戏自身 CSS 打架
        var root = host.attachShadow({ mode: 'open' });
        root.innerHTML = [
            '<style>',
            ':host{all:initial;}',
            '.ball{position:relative;z-index:2;width:64px;height:64px;border-radius:50%;box-sizing:border-box;',
            'background:radial-gradient(circle at 32% 28%,#7fdcff,#0f7fbf 72%);',
            'box-shadow:0 8px 22px rgba(0,0,0,.45),inset 0 0 0 1px rgba(255,255,255,.4);',
            'display:flex;align-items:center;justify-content:center;color:#fff;',
            'font:700 16px/1 "Microsoft YaHei",sans-serif;letter-spacing:1px;',
            'cursor:grab;user-select:none;touch-action:none;transition:transform .15s,box-shadow .15s;}',
            '.ball:hover{transform:scale(1.06);box-shadow:0 10px 26px rgba(0,0,0,.55),inset 0 0 0 1px rgba(255,255,255,.6);}',
            '.ball.dragging{cursor:grabbing;transform:scale(1.08);}',
            '.ball.active{background:radial-gradient(circle at 32% 28%,#8ef0b8,#0f9f63 72%);}',
            '.panel{position:fixed;z-index:1;display:none;width:340px;max-height:calc(100vh - 32px);',
            'overflow-y:auto;box-sizing:border-box;',
            'background:linear-gradient(160deg,rgba(28,30,40,.97),rgba(18,18,26,.97));',
            'border:1px solid #4fc3f7;border-radius:16px;',
            'padding:18px;color:#e9e9f2;font:14px/1.5 "Microsoft YaHei",sans-serif;',
            'box-shadow:0 18px 48px rgba(0,0,0,.65);}',
            '.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;}',
            '.title{color:#4fc3f7;font-weight:700;font-size:17px;letter-spacing:.5px;}',
            '.close{cursor:pointer;color:#9aa0ad;font-size:22px;line-height:1;padding:0 4px;}',
            '.close:hover{color:#fff;}',
            '.section-title{color:#7c8391;font-size:11px;font-weight:700;letter-spacing:2px;',
            'margin:14px 0 8px;border-bottom:1px solid #33333f;padding-bottom:4px;}',
            '.row{display:grid;grid-template-columns:42px minmax(0,1fr) 52px 52px;',
            'align-items:center;gap:8px;margin-bottom:11px;}',
            '.row label{color:#b8becc;}',
            '.row button{width:100%;padding:7px 0;}',
            'input{width:100%;box-sizing:border-box;min-width:0;background:#0f0f14;border:1px solid #3a3a48;',
            'color:#fff;border-radius:7px;padding:7px 10px;font:14px "Microsoft YaHei",sans-serif;outline:none;}',
            'input:focus{border-color:#4fc3f7;}',
            'input::placeholder{color:#7c8391;opacity:1;}',
            'input[type=number]::-webkit-inner-spin-button,',
            'input[type=number]::-webkit-outer-spin-button{-webkit-appearance:none;margin:0;}',
            'input[type=number]{-moz-appearance:textfield;appearance:textfield;}',
            'button.fill{padding:7px 6px;color:#9fe6b8;border-color:#2f7d4f;}',
            'button.fill:hover{background:#1f5c3a;border-color:#4cd98a;}',
            'button{cursor:pointer;border:1px solid #3a3a48;background:#2a2a36;color:#e9e9f2;',
            'border-radius:8px;padding:9px 12px;font:14px "Microsoft YaHei",sans-serif;transition:background .15s;}',
            'button:hover{background:#37415a;border-color:#4fc3f7;}',
            'button.primary{background:#4fc3f7;border-color:#4fc3f7;color:#10131a;font-weight:700;}',
            'button.primary:hover{background:#7ad4ff;}',
            '.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:10px 0;}',
            '.grid.one{grid-template-columns:1fr;}',
            'button:disabled{opacity:.4;cursor:not-allowed;background:#22222b;border-color:#33333f;color:#8b93a1;}',
            'button:disabled:hover{background:#22222b;border-color:#33333f;}',
            'button.win{border-color:#2f7d4f;}',
            'button.win:not(:disabled):hover{background:#1f5c3a;border-color:#4cd98a;}',
            'button.lose{border-color:#7d2f2f;}',
            'button.lose:not(:disabled):hover{background:#5c1f1f;border-color:#e06a6a;}',
            'button.on{background:#1f5c3a;border-color:#4cd98a;color:#d6ffe6;}',
            '.sep{height:1px;background:#33333f;margin:12px 0;}',
            '.tip{font-size:12px;color:#8ce99a;min-height:18px;line-height:1.4;word-break:break-all;}',
            'button.exit{width:100%;color:#ffb4b4;border-color:#7d2f2f;}',
            'button.exit:hover{background:#5c1f1f;border-color:#e06a6a;}',
            '.teleport{position:absolute;left:12px;right:12px;top:36px;z-index:5;display:none;',
            'background:#14141b;border:1px solid #4fc3f7;border-radius:12px;padding:16px;',
            'box-shadow:0 12px 28px rgba(0,0,0,.7);}',
            '.teleport .tp-row{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px;',
            'align-items:center;margin-bottom:10px;}',
            '.teleport .tp-actions{display:flex;gap:10px;justify-content:flex-end;}',
            '</style>',
            '<div class="ball" id="ball">功能</div>',
            '<div class="panel" id="panel">',
            '  <div class="head"><span class="title">功能面板</span><span class="close" id="close">×</span></div>',
            '  <div class="section-title">数值修改</div>',
            '  <div class="row"><label>生命</label><input id="hp" type="number" placeholder="9999"><button data-act="hp">应用</button><button data-act="hpfill" class="fill">回满</button></div>',
            '  <div class="row"><label>魔法</label><input id="mp" type="number" placeholder="9999"><button data-act="mp">应用</button><button data-act="mpfill" class="fill">回满</button></div>',
            '  <div class="row"><label>攻击</label><input id="atk" type="number" placeholder="999"><button data-act="atk">应用</button><span class="ph"></span></div>',
            '  <div class="row"><label>金币</label><input id="gold" type="number" placeholder="999999"><button data-act="gold">应用</button><span class="ph"></span></div>',
            '  <div class="grid">',
            '    <button id="max" class="primary">一键拉满</button>',
            '    <button id="radar">事件雷达：关</button>',
            '  </div>',
            '  <div class="section-title">地图与通行</div>',
            '  <div class="grid">',
            '    <button id="noclip">穿墙：关</button>',
            '    <button id="teleport-btn">地图传送</button>',
            '  </div>',
            '  <div class="section-title">战斗</div>',
            '  <div class="grid">',
            '    <button id="win" class="win" disabled>战胜</button>',
            '    <button id="lose" class="lose" disabled>战败</button>',
            '  </div>',
            '  <div class="grid">',
            '    <button id="zero-enemy">敌方生命清零</button>',
            '    <button id="zero-party">我方生命清零</button>',
            '  </div>',
            '  <div class="grid">',
            '    <button id="one-hit">一击必杀：关</button>',
            '    <button id="block-battle">屏蔽战斗：关</button>',
            '  </div>',
            '  <div class="sep"></div>',
            '  <div class="grid one">',
            '    <button id="exit" class="exit">回到主界面</button>',
            '  </div>',
            '  <div class="tip" id="tip">拖动圆球可移动位置</div>',
            '  <div class="teleport" id="teleport-box">',
            '    <div class="tp-row"><label>地图 ID</label><input id="tp-map" type="number" placeholder="如 12"></div>',
            '    <div class="tp-row"><label>X 坐标</label><input id="tp-x" type="number" placeholder="如 10"></div>',
            '    <div class="tp-row"><label>Y 坐标</label><input id="tp-y" type="number" placeholder="如 8"></div>',
            '    <div class="tip" id="tp-tip"></div>',
            '    <div class="tp-actions"><button id="tp-cancel">取消</button><button id="tp-go" class="primary">传送</button></div>',
            '  </div>',
            '</div>'
        ].join('');

        document.body.appendChild(host);

        ui.host = host;
        ui.btn = root.getElementById('ball');
        ui.panel = root.getElementById('panel');
        ui.tip = root.getElementById('tip');
        ui.radarBtn = root.getElementById('radar');
        ui.noclipBtn = root.getElementById('noclip');
        ui.winBtn = root.getElementById('win');
        ui.loseBtn = root.getElementById('lose');
        ui.zeroEnemyBtn = root.getElementById('zero-enemy');
        ui.zeroPartyBtn = root.getElementById('zero-party');
        ui.oneHitBtn = root.getElementById('one-hit');
        ui.blockBattleBtn = root.getElementById('block-battle');
        ui.teleportBtn = root.getElementById('teleport-btn');
        ui.teleportBox = root.getElementById('teleport-box');
        ui.tpMap = root.getElementById('tp-map');
        ui.tpX = root.getElementById('tp-x');
        ui.tpY = root.getElementById('tp-y');
        ui.tpTip = root.getElementById('tp-tip');

        // ---- 位置初始化：每次启动都回到右上角（本次会话内可拖动） ----
        placeBall(window.innerWidth - BALL_SIZE - 18, 88);

        // ---- 拖拽 / 点击 ----
        var drag = { active: false, moved: false, sx: 0, sy: 0, left: 0, top: 0 };

        function onPointerDown(e) {
            if (e.button !== 0 && e.pointerType === 'mouse') return;
            e.preventDefault();
            e.stopPropagation();

            var r = host.getBoundingClientRect();
            drag.active = true;
            drag.moved = false;
            drag.sx = e.clientX;
            drag.sy = e.clientY;
            drag.left = r.left;
            drag.top = r.top;
            ui.btn.classList.add('dragging');
            try { ui.btn.setPointerCapture(e.pointerId); } catch (err) { }

            window.addEventListener('pointermove', onPointerMove, true);
            window.addEventListener('pointerup', onPointerUp, true);
            window.addEventListener('pointercancel', onPointerUp, true);
        }

        function onPointerMove(e) {
            if (!drag.active) return;
            e.preventDefault();
            e.stopPropagation();

            var dx = e.clientX - drag.sx;
            var dy = e.clientY - drag.sy;
            if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 5) {
                drag.moved = true;
                togglePanel(false); // 开始拖动就收起面板
            }
            if (drag.moved) placeBall(drag.left + dx, drag.top + dy);
        }

        function onPointerUp(e) {
            if (!drag.active) return;
            drag.active = false;
            ui.btn.classList.remove('dragging');

            window.removeEventListener('pointermove', onPointerMove, true);
            window.removeEventListener('pointerup', onPointerUp, true);
            window.removeEventListener('pointercancel', onPointerUp, true);

            if (drag.moved) {
                // 位置仅本次会话有效，下次启动仍回到右上角
            } else {
                togglePanel(); // 没移动 → 视作点击
            }
        }

        ui.btn.addEventListener('pointerdown', onPointerDown);

        // ---- 面板交互 ----
        // 阻止事件冒泡到游戏（否则点击/按键会被游戏 UI 或按键系统吃掉）。
        // 注意：必须挂在「球 / 面板」自身上用冒泡阶段拦截；
        // 若在 host 上用捕获阶段 stopPropagation，会把内部按钮的事件也一起掐掉。
        var BLOCKED_EVENTS = ['pointerdown', 'pointerup', 'pointermove', 'click', 'dblclick',
            'mousedown', 'mouseup', 'keydown', 'keyup', 'wheel', 'contextmenu'];
        [ui.btn, ui.panel].forEach(function (el) {
            BLOCKED_EVENTS.forEach(function (evt) {
                el.addEventListener(evt, function (e) { e.stopPropagation(); }, false);
            });
        });

        root.getElementById('close').addEventListener('click', function () { togglePanel(false); });

        var inputs = {
            hp: root.getElementById('hp'),
            mp: root.getElementById('mp'),
            atk: root.getElementById('atk'),
            gold: root.getElementById('gold')
        };

        root.querySelectorAll('button[data-act]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var act = btn.getAttribute('data-act');
                if (act === 'hp') applyParam(0, inputs.hp, '全员生命');
                if (act === 'mp') applyParam(1, inputs.mp, '全员魔法');
                if (act === 'atk') applyParam(2, inputs.atk, '全员攻击力');
                if (act === 'gold') {
                    var res = setGold(valueOrDefault(inputs.gold));
                    setTip(res.msg, !res.ok);
                }
                if (act === 'hpfill') {
                    var rHp = fillToMax(0, '全员生命');
                    setTip(rHp.msg, !rHp.ok);
                }
                if (act === 'mpfill') {
                    var rMp = fillToMax(1, '全员魔法');
                    setTip(rMp.msg, !rMp.ok);
                }
            });
        });

        root.getElementById('max').addEventListener('click', function () {
            var r1 = setParamAll(0, 9999, '全员生命');
            var r2 = setParamAll(1, 9999, '全员魔法');
            var r3 = setParamAll(2, 999, '全员攻击力');
            var r4 = setGold(9999999);
            var ok = r1.ok && r2.ok && r3.ok && r4.ok;
            setTip(ok ? '已一键拉满：HP/MP 9999、攻击 999、金币 9999999' : (r1.msg || r2.msg || r3.msg || r4.msg), !ok);
            inputs.hp.value = 9999;
            inputs.mp.value = 9999;
            inputs.atk.value = 999;
            inputs.gold.value = 9999999;
        });

        ui.radarBtn.addEventListener('click', function () {
            if (window.cheatIsRadarOn()) {
                stopRadar();
                ui.radarBtn.innerText = '事件雷达：关';
                setTip('事件雷达已关闭', false);
            } else {
                startRadar();
                ui.radarBtn.innerText = '事件雷达：开';
                setTip('事件雷达已开启（青色框为地图事件）', false);
            }
        });

        ui.noclipBtn.addEventListener('click', function () {
            var on = setNoclip(!window.cheatIsNoclipOn());
            ui.noclipBtn.innerText = '穿墙：' + (on ? '开' : '关');
            setTip('穿墙已' + (on ? '开启' : '关闭') + '（只对玩家生效）', false);
        });

        ui.winBtn.addEventListener('click', function () {
            var res = forceVictory();
            setTip(res.msg, !res.ok);
        });

        ui.loseBtn.addEventListener('click', function () {
            var res = forceDefeat();
            setTip(res.msg, !res.ok);
        });

        ui.zeroEnemyBtn.addEventListener('click', function () {
            setTip(zeroEnemyHp() ? '已把敌方生命设为 0' : '未能清空敌方生命');
        });

        ui.zeroPartyBtn.addEventListener('click', function () {
            setTip(zeroPartyHp() ? '已把我方生命设为 0' : '未能清空我方生命');
        });

        ui.oneHitBtn.addEventListener('click', function () {
            var on = setOneHitKill(!window.cheatIsOneHitKillOn());
            ui.oneHitBtn.innerText = '一击必杀：' + (on ? '开' : '关');
            ui.oneHitBtn.classList.toggle('on', on);
            setTip('一击必杀已' + (on ? '开启：玩家一次攻击即可击倒敌人' : '关闭'));
        });

        ui.blockBattleBtn.addEventListener('click', function () {
            var on = setBlockBattle(!window.cheatIsBlockBattleOn());
            ui.blockBattleBtn.innerText = '屏蔽战斗：' + (on ? '开' : '关');
            ui.blockBattleBtn.classList.toggle('on', on);
            setTip('屏蔽战斗已' + (on ? '开启：不会进入战斗场景' : '关闭'));
        });

        ui.teleportBtn.addEventListener('click', openTeleport);
        root.getElementById('tp-cancel').addEventListener('click', closeTeleport);
        root.getElementById('tp-go').addEventListener('click', teleportFromDialog);
        root.getElementById('exit').addEventListener('click', exitToMenu);

        // 点击画面其它位置关闭面板
        document.addEventListener('pointerdown', function (e) {
            if (!ui.open) return;
            if (e.target === host || host.contains(e.target)) return;
            togglePanel(false);
        }, true);

        // 窗口尺寸变化时把球拉回可视区
        window.addEventListener('resize', function () {
            var r = host.getBoundingClientRect();
            placeBall(r.left, r.top);
            placePanel();
        });
    }

    // =====================================================================
    // 七、帮助与初始化
    // =====================================================================

    window.cheatExitGame = exitToMenu;

    window.cheatHelp = function () {
        console.log('%c[RPG 修改器] 右上角圆球点开即用；也可在控制台调用：\n' +
            '  cheatSetHp(9999)            全员生命\n' +
            '  cheatSetMp(9999)            全员魔法\n' +
            '  cheatSetAtk(9999)           全员攻击力\n' +
            '  cheatSetGold(999999)        金币\n' +
            '  cheatFillHp() / cheatFillMp()  回满生命 / 魔法\n' +
            '  cheatHightlightEventPos()   开启地图事件雷达\n' +
            '  cheatStopRadar()            关闭雷达\n' +
            '  cheatSetNoclip(true)        穿墙（无视地形障碍）\n' +
            '  cheatTeleport(mapId,x,y)    传送到指定地图坐标\n' +
            '  cheatBattleVictory() / cheatBattleDefeat()  调用游戏函数快速结算\n' +
            '  cheatZeroEnemyHp() / cheatZeroPartyHp()     直接把生命设为 0\n' +
            '  cheatSetOneHitKill(true)    一击必杀（不改攻击力）\n' +
            '  cheatSetBlockBattle(true)   屏蔽战斗\n' +
            '  cheatExitGame()             结束游戏返回主界面',
            'color:#4fc3f7');
    };

    window.__CHEAT_READY = VERSION;

    function mountWhenBodyReady() {
        if (!UI_ENABLED) return;
        if (document.body) {
            buildUI();
        } else {
            document.addEventListener('DOMContentLoaded', buildUI, { once: true });
        }
    }

    mountWhenBodyReady();

    console.log('%c[RPG 修改器] 已注入 ' + location.href + '，右上角圆球可打开功能面板',
        'color:#4fc3f7;font-weight:bold');
})();
