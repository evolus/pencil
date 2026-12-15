function PrototypePreviewPane() {
    BaseTemplatedWidget.call(this);

    this.applicationPane = null;
    this.document = null;
    this.startPage = null;
    this.currentPage = null;
    this.history = [];
    this.fit = true;
    this.showLinks = false;

    this.layers = [];
    this.hotspots = [];
    this.svg = null;
    this.pageSize = null;
    this.scale = 1;
    this.refreshTimer = null;
    this.flashTimer = null;
    this.flowViews = [];
    this.hint = null;
    this.hintIsForPage = false;
    this.pageVisitPending = false;
    this.hotspotSvg = this.hotspotLayer.querySelector("svg");

    this.refreshListener = this.scheduleRefresh.bind(this);
    this.resizeListener = this.layout.bind(this);
    this.keyListener = this.handleKeyDown.bind(this);

    this.setupToolbar();
    this.setupFlow();
    this.bind("click", this.handleStageClick, this.stage);
}
__extend(BaseTemplatedWidget, PrototypePreviewPane);

PrototypePreviewPane.WATCHED_EVENTS = ["p:ContentModified", "p:DocumentChanged", "p:ControllerStatusChanged"];
PrototypePreviewPane.REFRESH_DELAY = 300;
PrototypePreviewPane.STAGE_MARGIN = 24;
PrototypePreviewPane.SVG_LINE_HEIGHT = 1.428;
PrototypePreviewPane.HOTSPOT_OUTSET = 3;
PrototypePreviewPane.LABEL_GAP = 6;
PrototypePreviewPane.FLASH_DURATION = 700;
PrototypePreviewPane.HINT_DURATION = 4000;
PrototypePreviewPane.TRAIL_LENGTH = 6;
PrototypePreviewPane.linkHintShown = false;
PrototypePreviewPane.sharedUtil = require("./pencil-core/common/shared-util");

PrototypePreviewPane.KEY_MAP = [
    {keyCode: DOM_VK_ESCAPE, run: function () { this.applicationPane.closePrototypePreview(); }},
    {keyCode: DOM_VK_RETURN, ctrl: true, alt: true, ignoresRepeat: true, run: function () { this.applicationPane.closePrototypePreview(); }},
    {keyCode: DOM_VK_BACK_SPACE, run: function () { this.back(); }},
    {keyCode: DOM_VK_LEFT, alt: true, run: function () { this.back(); }},
    {keyCode: DOM_VK_LEFT, run: function () { this.navigateBy(-1); }},
    {keyCode: DOM_VK_PAGE_UP, run: function () { this.navigateBy(-1); }},
    {keyCode: DOM_VK_RIGHT, run: function () { this.navigateBy(1); }},
    {keyCode: DOM_VK_PAGE_DOWN, run: function () { this.navigateBy(1); }},
    {keyCode: DOM_VK_HOME, run: function () { this.restart(); }},
    {keyCode: DOM_VK_F, run: function () { this.setFit(!this.fit); }},
    {keyCode: DOM_VK_H, run: function () { this.toggleLinks(); }}
];

Config.PROTOTYPE_PREVIEW_FIT = Config.define("prototypePreview.fit", true);
Config.PROTOTYPE_PREVIEW_FLOW_VISIBLE = Config.define("prototypePreview.flowVisible", true);

PrototypePreviewPane.prototype.setupToolbar = function () {
    this.bind("click", this.back, this.backButton);
    this.bind("click", function () { this.navigateBy(-1); }, this.previousPageButton);
    this.bind("click", function () { this.navigateBy(1); }, this.nextPageButton);
    this.bind("click", function () { this.setFit(true); }, this.fitButton);
    this.bind("click", function () { this.setFit(false); }, this.actualSizeButton);
    this.bind("click", this.toggleLinks, this.linksButton);
    this.bind("click", function () { this.applicationPane.closePrototypePreview({editShownPage: true}); }, this.editPageButton);
    this.bind("click", function () { this.applicationPane.closePrototypePreview(); }, this.closeButton);

    this.pageCombo.renderer = function (page, forButtonDisplay) {
        if (forButtonDisplay) {
            return Dom.newDOMElement({
                _name: "hbox",
                "class": "PageName",
                _children: [{_name: "i", _text: "description"}, {_name: "span", _text: page.name}]
            });
        }
        var depth = 0;
        for (var p = page.parentPage; p; p = p.parentPage) depth ++;
        return Dom.newDOMElement({_name: "span", _text: page.name, style: "padding-left: " + (depth * 2) + "em;"});
    };
    this.bind("p:ItemSelected", function () { this.navigateTo(this.pageCombo.getSelectedItem()); }, this.pageCombo);

    // A disabled or hidden button drops the focus to the body; the stage needs it for the scroll keys.
    this.bind("click", function (event) {
        var inCombo = Dom.findUpward(event.target, function (n) { return n == this.pageCombo.node(); }.bind(this));
        if (this.isOpen() && !inCombo) this.stage.focus();
    }, this.toolbar);
    this.bind("p:PopupClosed", function () {
        if (this.isOpen()) this.stage.focus();
    }, this.toolbar);
};

PrototypePreviewPane.prototype.setupFlow = function () {
    this.bind("click", this.restart, this.restartButton);
    this.bind("click", function () {
        Config.set(Config.PROTOTYPE_PREVIEW_FLOW_VISIBLE, !Config.get(Config.PROTOTYPE_PREVIEW_FLOW_VISIBLE));
        this.invalidateFlowVisibility();
    }, this.flowToggleButton);
    this.bind("click", function (event) {
        var view = this.flowViews.find(function (v) { return v.node().contains(event.target); });
        if (view) this.navigateTo(view.page);
    }, this.flowThumbnailContainer);
    this.bind("click", function () { this.stage.focus(); }, this.flow);
};

PrototypePreviewPane.prototype.invalidateFlowVisibility = function () {
    var visible = Config.get(Config.PROTOTYPE_PREVIEW_FLOW_VISIBLE);
    this.flow.setAttribute("collapsed", !visible);
    this.flowToggleIcon.textContent = visible ? "expand_more" : "expand_less";
    this.flowToggleLabel.textContent = visible ? "Hide" : "Show";
    if (visible) this.revealCurrentThumbnail();
    this.layout();
};

PrototypePreviewPane.prototype.updateFlow = function (order) {
    var views = this.flowViews;
    var samePages = views.length == order.length && views.every(function (view, index) {
        return view.page == order[index] && view.pageTitle.textContent == order[index].name;
    });
    if (!samePages) {
        Dom.empty(this.flowThumbnailContainer);
        this.flowViews = order.map(function (page) {
            var view = new PageThumbnailView();
            view.setPage(page);
            this.flowThumbnailContainer.appendChild(view.node());
            return view;
        }, this);
    }
    this.flowViews.forEach(function (view) { view.selectPage(view.page == this.currentPage); }, this);
    this.updateTrail();
    this.revealCurrentThumbnail();
};

PrototypePreviewPane.prototype.updateTrail = function () {
    var trail = this.history.concat(this.currentPage);
    var shown = trail.slice(-PrototypePreviewPane.TRAIL_LENGTH);

    Dom.empty(this.flowTrail);
    var add = function (name, text, className) {
        this.flowTrail.appendChild(Dom.newDOMElement({_name: name, _text: text, "class": className}));
    }.bind(this);

    if (shown.length < trail.length) add("span", "\u2026", "More");
    shown.forEach(function (page, index) {
        if (this.flowTrail.firstChild) add("i", "chevron_right", "Separator");
        add("span", page.name, index == shown.length - 1 ? "Current" : "Visited");
    }, this);
};

PrototypePreviewPane.prototype.revealCurrentThumbnail = function () {
    var view = this.flowViews.find(function (v) { return v.page == this.currentPage; }, this);
    var node = view.node();
    this.flowThumbnails.invalidate();
    this.flowThumbnails.ensuareVisible(node.offsetLeft, node.offsetLeft + node.offsetWidth);
};

PrototypePreviewPane.prototype.handlePageInfoChangedEvent = function (event) {
    var view = this.flowViews.find(function (v) { return v.page == event.page; });
    if (view) view.setPage(event.page);
};

PrototypePreviewPane.prototype.showHint = function (message, detail, isForPage) {
    this.closeHint();
    this.hint = NotificationPopup.showHint(this.stage, message, detail, PrototypePreviewPane.HINT_DURATION);
    this.hintIsForPage = isForPage;
};

PrototypePreviewPane.prototype.closeHint = function () {
    if (this.hint) this.hint.close();
    this.hint = null;
};

PrototypePreviewPane.prototype.showVisitHint = function () {
    if (this.hotspots.length == 0) {
        this.showHint(this.currentPage.name + " has no links.", "Use the arrow keys or the page picker.", true);
    } else if (!PrototypePreviewPane.linkHintShown) {
        PrototypePreviewPane.linkHintShown = true;
        this.showHint("Click a linked shape to follow its link.", "Press Esc to return to the editor.", false);
    }
};

PrototypePreviewPane.prototype.updatePageControls = function () {
    var order = this.getPageOrder();
    this.pageCombo.setItems(order);
    this.pageCombo.selectItem(this.currentPage);
    this.pageCombo.node().setAttribute("title", this.currentPage.name);
    this.pageCounter.textContent = (order.indexOf(this.currentPage) + 1) + " / " + order.length;

    this.backButton.disabled = !this.canGoBack();
    this.previousPageButton.disabled = !this.getAdjacentPage(-1);
    this.nextPageButton.disabled = !this.getAdjacentPage(1);

    this.updateFlow(order);
};

PrototypePreviewPane.prototype.isOpen = function () {
    return this.document != null;
};

PrototypePreviewPane.prototype.open = function (startPage) {
    this.document = Pencil.controller.doc;
    this.startPage = startPage;
    this.history = [];
    this.fit = Config.get(Config.PROTOTYPE_PREVIEW_FIT);
    this.setShowLinks(false);

    this.writeFrameDocument();

    PrototypePreviewPane.WATCHED_EVENTS.forEach(function (name) {
        document.documentElement.addEventListener(name, this.refreshListener, false);
    }, this);
    window.addEventListener("resize", this.resizeListener, false);
    window.addEventListener("keydown", this.keyListener, true);

    this.showPage(startPage);
    this.invalidateFlowVisibility();
    this.stage.focus();
};

PrototypePreviewPane.prototype.close = function () {
    if (this.pageCombo.popup.isVisible()) this.pageCombo.popup.close();

    PrototypePreviewPane.WATCHED_EVENTS.forEach(function (name) {
        document.documentElement.removeEventListener(name, this.refreshListener, false);
    }, this);
    window.removeEventListener("resize", this.resizeListener, false);
    window.removeEventListener("keydown", this.keyListener, true);
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    window.clearTimeout(this.flashTimer);
    this.flashTimer = null;
    this.stage.removeAttribute("flash");
    this.closeHint();
    this.pageVisitPending = false;
    this.flowViews = [];
    Dom.empty(this.flowThumbnailContainer);

    Dom.empty(this.frame.contentDocument.body);
    this.clearHotspots();
    this.document = null;
    this.startPage = null;
    this.currentPage = null;
    this.history = [];
    this.layers = [];
    this.svg = null;
    this.pageSize = null;
};

PrototypePreviewPane.prototype.showPage = function (page) {
    this.currentPage = page;
    this.pageVisitPending = true;
    if (this.hintIsForPage) this.closeHint();
    this.render(false);
};

PrototypePreviewPane.prototype.navigateTo = function (page) {
    if (page == this.currentPage) return;
    this.history.push(this.currentPage);
    this.showPage(page);
};

PrototypePreviewPane.prototype.canGoBack = function () {
    return this.history.length > 0;
};

PrototypePreviewPane.prototype.back = function () {
    var pages = this.document.pages;
    while (this.history.length > 0) {
        var page = this.history.pop();
        if (pages.indexOf(page) >= 0) {
            this.showPage(page);
            return;
        }
    }
};

PrototypePreviewPane.prototype.restart = function () {
    this.history = [];
    this.showPage(this.startPage);
};

PrototypePreviewPane.prototype.getPageOrder = function () {
    var order = [];
    var add = function (page) {
        order.push(page);
        page.children.forEach(add);
    };
    Pencil.controller.getRootPages().forEach(add);
    return order;
};

PrototypePreviewPane.prototype.getAdjacentPage = function (delta) {
    var order = this.getPageOrder();
    return order[order.indexOf(this.currentPage) + delta] || null;
};

PrototypePreviewPane.prototype.navigateBy = function (delta) {
    var page = this.getAdjacentPage(delta);
    if (page) this.navigateTo(page);
};

PrototypePreviewPane.prototype.setFit = function (fit) {
    this.fit = fit;
    Config.set(Config.PROTOTYPE_PREVIEW_FIT, fit);
    this.layout();
};

PrototypePreviewPane.prototype.setShowLinks = function (show) {
    this.showLinks = show;
    this.stage.setAttribute("show-links", show);
    this.linksButton.setAttribute("checked", show);
};

PrototypePreviewPane.prototype.toggleLinks = function () {
    if (this.hotspots.length > 0) this.setShowLinks(!this.showLinks);
};

PrototypePreviewPane.prototype.handleKeyDown = function (event) {
    // An open menu or dialog owns the keyboard; editor commands are already off while one is open.
    if (Popup.hasShowPopup()) return;

    var ctrl = IS_MAC ? event.metaKey : event.ctrlKey;
    var isDevToolsShortcut = ctrl && event.altKey && event.shiftKey && event.keyCode == DOM_VK_P;
    if (isDevToolsShortcut) return;

    event.stopPropagation();

    var entry = PrototypePreviewPane.KEY_MAP.find(function (e) {
        return e.keyCode == event.keyCode && !!e.ctrl == ctrl && !!e.alt == event.altKey && !event.shiftKey;
    });
    // Tab would move the focus into an iframe, where this listener gets no keys.
    if (entry || event.keyCode == DOM_VK_TAB) event.preventDefault();
    if (entry && !(entry.ignoresRepeat && event.repeat)) entry.run.call(this);
};

PrototypePreviewPane.prototype.writeFrameDocument = function () {
    var faces = [].concat(FontLoader.systemRepo.faces).concat(FontLoader.instance.allFaces);
    var css = "html, body { margin: 0px; padding: 0px; overflow: hidden; background: transparent; }\n"
            + "svg { display: block; line-height: " + PrototypePreviewPane.SVG_LINE_HEIGHT + "; }\n"
            + PrototypePreviewPane.sharedUtil.buildFontFaceCSS(faces);

    var doc = this.frame.contentDocument;
    doc.open();
    doc.write("<!DOCTYPE html><html><head><meta charset=\"utf-8\"/><style>" + css + "</style></head><body></body></html>");
    doc.close();
};

PrototypePreviewPane.prototype.getBackgroundChain = function (page) {
    var chain = [];
    for (var p = page; p && chain.indexOf(p) < 0; p = p.backgroundPage) chain.push(p);
    return chain;
};

PrototypePreviewPane.prototype.render = function (keepScroll) {
    var page = this.currentPage;
    this.updatePageControls();

    var scrollLeft = this.stage.scrollLeft;
    var scrollTop = this.stage.scrollTop;

    var doc = this.frame.contentDocument;
    var margin = Pencil.controller.getDocumentPageMargin() || 0;
    this.pageSize = {w: page.width - 2 * margin, h: page.height - 2 * margin};

    var svg = doc.createElementNS(PencilNamespaces.svg, "svg");
    svg.setAttribute("viewBox", [margin, margin, this.pageSize.w, this.pageSize.h].join(" "));

    var chain = this.getBackgroundChain(page);
    var deepest = chain[chain.length - 1];
    var layers = [];
    var error = null;

    try {
        if (deepest.backgroundColor) {
            var rect = doc.createElementNS(PencilNamespaces.svg, "rect");
            rect.setAttribute("x", "0");
            rect.setAttribute("y", "0");
            rect.setAttribute("width", deepest.width);
            rect.setAttribute("height", deepest.height);
            rect.setAttribute("style", "stroke: none; fill: " + deepest.backgroundColor.toRGBAString() + ";");
            svg.appendChild(rect);
        }

        for (var i = chain.length - 1; i >= 0; i --) {
            var layer = doc.createElementNS(PencilNamespaces.svg, "g");
            var pageSVG = doc.importNode(Pencil.controller.getPageSVG(chain[i]), true);
            while (pageSVG.firstChild) layer.appendChild(pageSVG.firstChild);
            svg.appendChild(layer);
            layers.push({page: chain[i], node: layer});
        }
    } catch (e) {
        console.error("Prototype preview: unable to render page " + page.name, e);
        error = e;
        Dom.empty(svg);
        layers = [];
    }

    Dom.empty(doc.body);
    doc.body.appendChild(svg);
    this.svg = svg;
    this.layers = layers;
    this.clearHotspots();

    this.stage.setAttribute("render-error", error != null);
    this.errorMessage.textContent = error ? "Unable to render page \"" + page.name + "\".\n" + error : "";

    this.layout();

    this.stage.scrollLeft = keepScroll ? scrollLeft : 0;
    this.stage.scrollTop = keepScroll ? scrollTop : 0;

    if (error) {
        this.linksButton.disabled = true;
        return;
    }

    // Text boxes have their final size only once the frame fonts are loaded.
    doc.fonts.ready.then(function () {
        if (this.layers == layers) this.collectHotspots();
    }.bind(this));
};

PrototypePreviewPane.prototype.collectHotspots = function () {
    var layers = this.layers;
    var firstActive = layers.length - 1;
    while (firstActive > 0 && layers[firstActive].page.copyBackgroundLinks) firstActive --;

    var svgRect = this.svg.getBoundingClientRect();
    var hotspots = [];

    for (var i = firstActive; i < layers.length; i ++) {
        var nodes = layers[i].node.querySelectorAll("g");
        for (var j = 0; j < nodes.length; j ++) {
            var g = nodes[j];
            var pageId = g.getAttributeNS(PencilNamespaces.p, "RelatedPage");
            if (!pageId) continue;
            var target = Pencil.controller.findPageById(pageId);
            if (!target) continue;

            var r = g.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;

            hotspots.push({
                shapeId: g.getAttribute("id"),
                target: target,
                background: layers[i].page != this.currentPage,
                x: (r.left - svgRect.left) / this.scale,
                y: (r.top - svgRect.top) / this.scale,
                w: r.width / this.scale,
                h: r.height / this.scale
            });
        }
    }

    hotspots.forEach(function (hotspot) {
        var rect = document.createElementNS(PencilNamespaces.svg, "rect");
        rect.setAttribute("rx", "4");
        rect.setAttribute("background", hotspot.background);
        rect.addEventListener("mouseenter", this.showHotspotLabel.bind(this, hotspot), false);
        rect.addEventListener("mouseleave", this.hideHotspotLabel.bind(this), false);
        this.hotspotSvg.appendChild(rect);
        hotspot.node = rect;
    }, this);

    this.hotspots = hotspots;
    this.linksButton.disabled = hotspots.length == 0;
    this.layoutHotspots();

    if (this.pageVisitPending) {
        this.pageVisitPending = false;
        this.showVisitHint();
    }
};

PrototypePreviewPane.prototype.clearHotspots = function () {
    this.hotspots = [];
    Dom.empty(this.hotspotSvg);
    this.hideHotspotLabel();
};

PrototypePreviewPane.prototype.layoutHotspots = function () {
    var s = this.scale;
    var o = PrototypePreviewPane.HOTSPOT_OUTSET;
    this.hotspots.forEach(function (hotspot) {
        hotspot.node.setAttribute("x", hotspot.x * s - o);
        hotspot.node.setAttribute("y", hotspot.y * s - o);
        hotspot.node.setAttribute("width", hotspot.w * s + 2 * o);
        hotspot.node.setAttribute("height", hotspot.h * s + 2 * o);
    });
    this.hideHotspotLabel();
};

PrototypePreviewPane.prototype.showHotspotLabel = function (hotspot) {
    var s = this.scale;
    var offset = PrototypePreviewPane.HOTSPOT_OUTSET + PrototypePreviewPane.LABEL_GAP;

    this.hotspotLabelText.textContent = hotspot.target.name;
    this.hotspotLabel.setAttribute("visible", "true");

    var left = (hotspot.x + hotspot.w) * s + offset;
    if (left + this.hotspotLabel.offsetWidth > this.sheet.clientWidth) {
        left = hotspot.x * s - offset - this.hotspotLabel.offsetWidth;
    }
    this.hotspotLabel.style.left = left + "px";
    this.hotspotLabel.style.top = (hotspot.y + hotspot.h / 2) * s + "px";
};

PrototypePreviewPane.prototype.hideHotspotLabel = function () {
    this.hotspotLabel.removeAttribute("visible");
};

PrototypePreviewPane.prototype.handleStageClick = function (event) {
    var hotspot = this.hotspots.find(function (h) { return h.node == event.target; });
    if (hotspot) {
        this.navigateTo(hotspot.target);
    } else {
        this.flashHotspots();
    }
};

PrototypePreviewPane.prototype.flashHotspots = function () {
    window.clearTimeout(this.flashTimer);
    this.stage.setAttribute("flash", "true");
    this.flashTimer = window.setTimeout(function () {
        this.flashTimer = null;
        this.stage.removeAttribute("flash");
    }.bind(this), PrototypePreviewPane.FLASH_DURATION);
};

PrototypePreviewPane.prototype.layout = function () {
    var m = 2 * PrototypePreviewPane.STAGE_MARGIN;
    this.scale = this.fit
            ? Math.min(1, (this.stage.clientWidth - m) / this.pageSize.w, (this.stage.clientHeight - m) / this.pageSize.h)
            : 1;

    var w = Math.round(this.pageSize.w * this.scale);
    var h = Math.round(this.pageSize.h * this.scale);
    this.svg.setAttribute("width", w);
    this.svg.setAttribute("height", h);
    this.sheet.style.width = w + "px";
    this.sheet.style.height = h + "px";
    this.stage.setAttribute("fit", this.fit);
    this.fitButton.setAttribute("checked", this.fit);
    this.actualSizeButton.setAttribute("checked", !this.fit);
    this.zoomGroup.setAttribute("label", Math.round(this.scale * 100) + "%");
    this.layoutHotspots();
};

PrototypePreviewPane.prototype.scheduleRefresh = function () {
    window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(this.refresh.bind(this), PrototypePreviewPane.REFRESH_DELAY);
};

PrototypePreviewPane.prototype.refresh = function () {
    this.refreshTimer = null;
    var doc = Pencil.controller.doc;
    if (doc != this.document || doc.pages.length == 0) {
        this.applicationPane.closePrototypePreview();
        return;
    }

    var exists = function (page) { return doc.pages.indexOf(page) >= 0; };
    this.history = this.history.filter(exists);

    if (exists(this.currentPage)) {
        this.render(true);
        return;
    }
    if (!exists(this.startPage)) this.startPage = doc.pages[0];
    this.showPage(this.startPage);
};
