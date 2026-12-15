function PrototypePreviewPane() {
    BaseTemplatedWidget.call(this);

    this.applicationPane = null;
    this.document = null;
    this.startPage = null;
    this.currentPage = null;
    this.history = [];
    this.fit = true;
    this.showLinks = false;

    this.renderer = new PrototypePageRenderer(this.frame);
    this.rendered = null;
    this.hotspots = [];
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
PrototypePreviewPane.HOTSPOT_OUTSET = 3;
PrototypePreviewPane.LABEL_GAP = 6;
PrototypePreviewPane.FLASH_DURATION = 700;
PrototypePreviewPane.HINT_DURATION = 4000;
PrototypePreviewPane.TRAIL_LENGTH = 6;
PrototypePreviewPane.linkHintShown = false;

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

    this.renderer.writeFrameDocument();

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

    this.renderer.clear();
    this.clearHotspots();
    this.document = null;
    this.startPage = null;
    this.currentPage = null;
    this.history = [];
    this.rendered = null;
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

PrototypePreviewPane.prototype.render = function (keepScroll) {
    var page = this.currentPage;
    this.updatePageControls();

    var scrollLeft = this.stage.scrollLeft;
    var scrollTop = this.stage.scrollTop;

    var rendered = this.renderer.render(page);
    var error = rendered.error;
    this.rendered = rendered;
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

    this.renderer.whenFontsLoaded().then(function () {
        if (this.rendered == rendered) this.updateHotspots();
    }.bind(this));
};

PrototypePreviewPane.prototype.updateHotspots = function () {
    this.hotspots = this.renderer.collectHotspots(this.rendered, this.scale);

    this.hotspots.forEach(function (hotspot) {
        var rect = document.createElementNS(PencilNamespaces.svg, "rect");
        rect.setAttribute("rx", "4");
        rect.setAttribute("background", hotspot.source != this.currentPage);
        rect.addEventListener("mouseenter", this.showHotspotLabel.bind(this, hotspot), false);
        rect.addEventListener("mouseleave", this.hideHotspotLabel.bind(this), false);
        this.hotspotSvg.appendChild(rect);
        hotspot.node = rect;
    }, this);

    this.linksButton.disabled = this.hotspots.length == 0;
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
    var size = this.rendered.size;
    this.scale = this.fit
            ? Math.min(1, (this.stage.clientWidth - m) / size.w, (this.stage.clientHeight - m) / size.h)
            : 1;

    var w = Math.round(size.w * this.scale);
    var h = Math.round(size.h * this.scale);
    this.rendered.svg.setAttribute("width", w);
    this.rendered.svg.setAttribute("height", h);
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
