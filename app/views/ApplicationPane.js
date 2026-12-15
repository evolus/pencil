function ApplicationPane() {
    BaseTemplatedWidget.call(this);
    this.busyCount = 0;
    Pencil.boot();

    this.canvasPool = new CanvasPool(this, 3);
    this.controller = new Controller(this.canvasPool, this);
    this.rasterizer = new Rasterizer(this.controller);
    this.canvasMenu = new CanvasMenu();

    this._defaultDocumentHandler = new DocumentHandler(this.controller);
    this._useUtilityDocumentHandler = false;

    Object.defineProperty(this, "documentHandler", {
        get() {
            return this._useUtilityDocumentHandler ? this._utilityDocumentHandler : this._defaultDocumentHandler;
        }
    });

    this._utilityDocumentHandler = new DocumentHandler(this.controller);

    Pencil.controller = this.controller;
    Pencil.rasterizer = this.rasterizer;

    this.sharedFontEditor.applicationPane = this;

    //this.toolBarSrollView.setWheelAllow(false);

    this.bind("focusout", function(ev) {
        if (ev.target) {
            this.toolBarSrollView.setWheelAllow(true);
        }
    }, this.toolBarSrollView.node());

    this.bind("focusin", function(ev) {
        if (ev.target) {
            this.toolBarSrollView.setWheelAllow(false);
        }
    }, this.toolBarSrollView.node());

    var thiz = this;
    this.mainMenu = new MainMenu(this.menuIcon);
    this.bind("click", function (event) {
        if (thiz.mainMenu.isVisible()){
            thiz.mainMenu.hide();
            return;
        }
        thiz.mainMenu.showMenu(this.menuIcon, "left-inside", "bottom", 0, 0);
    }, this.menuIcon);

    this.bind("p:DocumentChanged", this.onDocumentChanged, this.node());
    window.globalEventBus.listen("doc-options-change", this.onDocumentOptionsChanged.bind(this));

    this.bind("p:PageInfoChanged", function (event) {
        this.pageListView.handlePageInfoChangedEvent(event);
        this.prototypePreviewPane.handlePageInfoChangedEvent(event);
    });
    this.bind("p:ControllerStatusChanged", function (event) {
        this.invalidateUIForControllerStatus();
    });
    this.bind("p:ZoomChanged", function (event) {
        this.invalidateZoom();
    });

    var lastOverflowX = null;
    var lastOverflowY = null;

    var overflowChecker = function () {
        var pane = thiz.activeCanvas ? thiz.activeCanvas._scrollPane : null;
        if (!pane) {
            window.setTimeout(overflowChecker, 100);
            return;
        }
        var overflowX = pane.scrollWidth > pane.clientWidth;
        var overflowY = pane.scrollHeight > pane.clientHeight;

        if (pane.lastOverflowX == null || pane.lastOverflowX != overflowX || pane.lastOverflowY == null || pane.lastOverflowY != overflowY) {
            pane.setAttribute("overflowx", overflowX);
            pane.setAttribute("overflowy", overflowY);

            pane.style.transform = "";
            pane.style.transform = "translateZ(0)";
        }

        pane.lastOverflowX = overflowX;
        pane.lastOverdlowY = overflowY;

        window.setTimeout(overflowChecker, 100);
    };
    //overflowChecker();


    this.pageListView.setController(this.controller);

    this.prototypePreviewPane.applicationPane = this;
    this.previewToolbarContainer.appendChild(this.prototypePreviewPane.toolbar);

    //preventing drag and drop

    document.addEventListener('dragover', function (event) {
        event.preventDefault();
        return false;
    }, false);

    document.addEventListener('drop', function (event) {
        event.preventDefault();
        return false;
    }, false);

    ApplicationPane._instance = this;

    this.bind("dblclick", function (event) {
        if (event.target.nodeName == "input") {
            event.target.select();
        }
    }, this.toolbarContainer)

    Pencil.handleArguments();
    FontLoader.instance.loadFonts();

    this._createUtilCanvas();
}
__extend(BaseTemplatedWidget, ApplicationPane);
ApplicationPane.prototype.onAttached = function () {
    var thiz = this;
    this.invalidateUIForConfig();
    this.showStartupPane();
    window.setTimeout(function () {
        this.leftSidePane.invalidateUI();
        this.rightSidePane.invalidateUI();
    }.bind(this), 200);
    // window.setTimeout(function () {
    //     Pencil.documentHandler.newDocument();
    //     console.log("starting image editor...");
    //     ImageData.fromExternalToImageData("/home/dgthanhan/Pictures/pencil-mac-dragto.png", function (imageData) {
    //         console.log("image data", imageData);
    //         var dialog = new ImageEditorDialog();
    //         dialog.open({
    //             imageData: imageData,
    //             onDone: function (newImageData) {
    //                 console.log("Updated data:", newImageData);
    //             }
    //         });
    //     });
    // }, 100);
    window.setTimeout(function () {
        if (typeof UpdateService !== "undefined") {
            UpdateService.checkForUpdates({ manual: false });
        }
    }, 3000);

    window.setTimeout(function () {
        if (typeof StencilUpdateService !== "undefined") {
            StencilUpdateService.checkForUpdates();
        }
    }, 10000);

    if (typeof AgentStatusPill !== "undefined" && typeof AgentStatusPill.init === "function") {
        AgentStatusPill.init(this.mainArea);
    }
};

Config.UI_CUSTOM_FONT_FAMILY = Config.define("ui.customUIFontFamily", "");
Config.UI_CUSTOM_FONT_SIZE = Config.define("ui.customUIFontSize", "");

ApplicationPane.prototype.invalidateUIForConfig = function () {
    debug("BOOT: invalidating UI using configuration");
    var useCompactLayout = Config.get("view.useCompactLayout", false);
    document.body.setAttribute("compact-layout", useCompactLayout);

    var family = "system-ui"; //Config.get(Config.UI_CUSTOM_FONT_FAMILY);
    if (family) document.body.style.fontFamily = family;

    var size = Config.get(Config.UI_CUSTOM_FONT_SIZE);
    if (size) document.body.style.fontSize = size;

    this.toolBarSrollView.invalidate();
};
ApplicationPane.prototype.updateDocumentTitle = function () {
    if (this.controller.doc) {
        var prefix = (this.controller.modified && this.controller.documentPath) ? "*" : "";
        document.title = prefix + this.controller.getDocumentName() + " - Pencil";
    } else {
        document.title = "Pencil";
    }
};
ApplicationPane.prototype.invalidateUIForControllerStatus = function () {
    this.updateDocumentTitle();
    if (this.controller.doc) {
        this.pageListView.node().style.display = "inline-block";
        this.pageListView.renderPages();
    } else {
        this.pageListView.node().style.display = "none";
    }
};
ApplicationPane.prototype.getCanvasContainer = function () {
    return this.contentBody;
};
ApplicationPane.prototype.createCanvas = function () {
    var w = 400;
    var h = 400;

    var doc = this.getCanvasContainer().ownerDocument;

    var scrollPane = doc.createElement("hbox");
    Dom.addClass(scrollPane, "CanvasScrollPane");
    scrollPane.setAttribute("flex", "1");

    var wrapper = doc.createElement("div");
    Dom.addClass(wrapper, "CanvasWrapper");
    wrapper.setAttribute("tabindex", 0);
    scrollPane.appendChild(wrapper);

    var container = doc.createElement("div");
    wrapper.appendChild(container);
    container.style.width = w + "px";
    container.style.height = h + "px";
    Dom.addClass(container, "Canvas");

    var stencilToolbar = new StencilShapeCanvasToolbar().into(wrapper);

    var canvas = null;


    scrollPane.addEventListener("mousedown", function (e) {
        scrollPane._mouseDownAt = e.timeStamp;
    });

    scrollPane.addEventListener("mouseup", function (e) {
        if (!scrollPane._mouseDownAt || (e.timeStamp - scrollPane._mouseDownAt) > 150) return;
        if (!Dom.findParentWithClass(e.target, "CanvasWrapper")) {
            if (!canvas.isSelectingRange && !canvas.isPanning && !canvas.spaceHeld) canvas.selectNone();
        }
    });

    canvas = new Canvas(container, null, scrollPane);

    this.getCanvasContainer().appendChild(scrollPane);
    wrapper._canvas = canvas;
    scrollPane._canvas = canvas;
    canvas._wrapper = wrapper;
    canvas._scrollPane = scrollPane;

    scrollPane.style.display = "none";

    stencilToolbar.canvas = canvas;

    canvas.element.addEventListener("p:SizeChanged", function () {
        var w = Math.ceil(canvas.width * canvas.zoom);
        var h = Math.ceil(canvas.height * canvas.zoom);
        container.style.width = w + "px";
        container.style.height = h + "px";
        container.parentNode.style.width = w + "px";
        container.parentNode.style.height = h + "px";
    }, false);
    return canvas;
};
ApplicationPane.prototype.onDocumentChanged = function () {
    this.pageListView.currentPage = this.controller.activePage;
    if (this.pageListView.currentPage != null && this.pageListView.currentPage.canvas != null) {
        this.pageListView.currentPage.canvas._sayTargetChanged();
    }
    this.pageListView.renderPages();

    this.onDocumentOptionsChanged();
};
ApplicationPane.prototype.onDocumentOptionsChanged = function () {
    this.getCanvasContainer().setAttribute("stencil-dev-mode", StencilCollectionBuilder.isDocumentConfiguredAsStencilCollection() ? true : false);
};

ApplicationPane.prototype.activatePage = function (page) {
    this.pageListView.activatePage(page);
}
ApplicationPane.prototype.testSave = function () {
    this.documentHandler.newDocument();
    var options = {
        name: "Sample page",
        width: 1000,
        height: 1000,
        backgroundPageId: null,
        backgroundColor: null,
        note: "",
        parentPageId: null,
        activateAfterCreate: false
    };
    var page = this.controller.newPage(options);
    page.canvas = Pencil.activeCanvas;

    this.controller.serializePage(page, page.tempFilePath);
};
ApplicationPane.prototype.setActiveCanvas = function (canvas) {
    if (this.activeCanvas && this.activeCanvas != canvas) {
        this.activeCanvas._cachedState = this.activeCanvas.getCanvasState();

    }

    for (var i = 0; i < this.getCanvasContainer().childNodes.length; i ++) {
        var scrollPane = this.getCanvasContainer().childNodes[i];
        if (!scrollPane.getAttribute) continue;
        scrollPane.style.display = (canvas != null && canvas._scrollPane == scrollPane) ? "flex" : "none";
    }

    Pencil.activeCanvas = canvas;
    this.activeCanvas = canvas;

    if (canvas != null) {
        this.startupDocumentView.node().style.display = "none";
        if (canvas.__dirtyGraphic) {
            canvas.invalidateAll();
            canvas.__dirtyGraphic = false;
        }
        canvas.focus();
    }

    this.invalidateZoom();
    Dom.emitEvent("p:CanvasActived", this.node(), {
        canvas: canvas
    });
};
ApplicationPane.prototype.invalidateZoom = function () {
    this.zoomToolbar.setAttribute("label", Pencil.activeCanvas ? (Math.round(Pencil.activeCanvas.zoom * 100) + "%") : "100%") ;
};
ApplicationPane.prototype.showStartupPane = function () {
    debug("BOOT: Showing startup pane...");
    Pencil.documentHandler.preDocument = null;
    if (Pencil.controller.activePage) {
        Pencil.controller.activePage.canvas.selectNone();
    }
    this.setActiveCanvas(null);
    this.startupDocumentView.reload();
    this.startupDocumentView.node().style.display = "flex";

    this.invalidateUIForControllerStatus();
    debug("BOOT:   >> Done");
};
const NO_CONTENT_VALUE = 22;
ApplicationPane.prototype.getNoContentValue = function () {
    var compact = Config.get("view.useCompactLayout", false);
    return compact ? 10 : NO_CONTENT_VALUE;
}
ApplicationPane.prototype.getCanvasToolbarHeight = function () {
    return StencilCollectionBuilder.isDocumentConfiguredAsStencilCollection() ? Math.round(3 * Util.em()) : 0;
};
ApplicationPane.prototype.getPreferredCanvasSize = function () {
    var toolbarPadding = this.getCanvasToolbarHeight();

    return {
        w: Math.round(this.contentBody.offsetWidth - 2 * Pencil._getCanvasPadding()) - this.getNoContentValue(),
        h: Math.round(this.contentBody.offsetHeight - 2 * Pencil._getCanvasPadding()) - this.getNoContentValue() - toolbarPadding
    }
};
ApplicationPane.prototype.getBestFitSize = function () {
    var zoom = Pencil.activeCanvas ? (1 / Pencil.activeCanvas.zoom) : 1;
    var toolbarPadding = this.getCanvasToolbarHeight();

    return [zoom * (this.contentBody.offsetWidth - 2 * Pencil._getCanvasPadding() - this.getNoContentValue()),
            zoom * (this.contentBody.offsetHeight - 2 * Pencil._getCanvasPadding() - this.getNoContentValue() - toolbarPadding)].join("x");
};
ApplicationPane.prototype.getBestFitSizeObject = function () {
    var zoom = Pencil.activeCanvas ? (1 / Pencil.activeCanvas.zoom) : 1;
    var toolbarPadding = this.getCanvasToolbarHeight();
    return {width: zoom * (this.contentBody.offsetWidth - 2 * Pencil._getCanvasPadding() - this.getNoContentValue()), height: zoom * (this.contentBody.offsetHeight - 2 * Pencil._getCanvasPadding() - this.getNoContentValue() - toolbarPadding)};
};
ApplicationPane.prototype.showBusyIndicator = function () {
    this.currentBusyOverlay = document.createElement("div");
    document.body.appendChild(this.currentBusyOverlay);
    this.currentBusyOverlay.style.cssText = "position: absolute; z-index:1000; top: 0px; left: 0px; right: 0px; bottom: 0px; cursor: wait;";
};
ApplicationPane.prototype.hideBusyIndicator = function () {
    if (this.currentBusyOverlay) {
        if (this.currentBusyOverlay.parentNode) this.currentBusyOverlay.parentNode.removeChild(this.currentBusyOverlay);
        this.currentBusyOverlay = null;
    }
};
ApplicationPane.prototype.busy = function () {
    this.busyCount ++;
    if (this.busyCount == 1) this.showBusyIndicator();
};

ApplicationPane.prototype.unbusy = function () {
    if (this.busyCount > 0) this.busyCount --;
    if (this.busyCount == 0) this.hideBusyIndicator();
};
ApplicationPane.prototype.unbusyAfter = function (callback) {
    return function() {
        try {
            callback.apply(this, arguments);
        } finally {
            ApplicationPane._instance.unbusy();
        }
    };
};
ApplicationPane.prototype.invalidatePropertyEditor = function () {
    if (!Pencil.activeCanvas.currentController) {
        this.sharedPropertyEditor.detach();
    }
};
ApplicationPane.prototype.toggleFullscreen = function () {
    var browserWindow = remote.getCurrentWindow();
    var fullscreen = !browserWindow.isFullScreen();
    if (fullscreen) {
        this.shouldRestoreSidePane = this.leftSidePane.isOpen();
    }

    browserWindow.setFullScreen(fullscreen);
    this.validateFullScreen();
};
ApplicationPane.prototype.validateFullScreen = function () {
    var browserWindow = remote.getCurrentWindow();
    var fullscreen = browserWindow.isFullScreen();
    Dom.toggleClass(document.body, "Fullscreen", fullscreen);
    if (fullscreen) {
        this.leftSidePane.collapseAll();
    } else {
        if (this.shouldRestoreSidePane) this.leftSidePane.openLast();
    }
};
ApplicationPane.prototype.toggleLeftPane = function () {
    if (this.leftSidePane.isOpen()) {
        this.leftSidePane.collapseAll();
    } else {
        this.leftSidePane.openLast();
    }
};

ApplicationPane.prototype.isPrototypePreviewOpen = function () {
    return this.prototypePreviewPane.isOpen();
};
ApplicationPane.prototype.openPrototypePreview = function (page) {
    var doc = this.controller.doc;
    if (!doc) throw new Error("Prototype preview requires an open document.");
    page = page || this.controller.activePage;
    if (doc.pages.indexOf(page) < 0) throw new Error("Prototype preview: page is not in the open document: " + page);

    this.mainArea.setAttribute("preview-mode", "true");
    this.prototypePreviewPane.open(page);
};
ApplicationPane.prototype.closePrototypePreview = function (options) {
    var shownPage = this.prototypePreviewPane.currentPage;
    this.prototypePreviewPane.close();
    this.mainArea.removeAttribute("preview-mode");
    this.toolBarSrollView.invalidate();

    if (options && options.editShownPage) this.activatePage(shownPage);
    if (Pencil.activeCanvas) Pencil.activeCanvas.focus();
};

ApplicationPane.prototype.setContentVisible = function (visible) {
    this.contentBody.style.visibility = visible ? "visible" : "hidden";
};

ApplicationPane.prototype._createUtilCanvas = function () {
    var w = 400;
    var h = 400;

    var doc = this.hiddenElementsContainer.ownerDocument;

    var scrollPane = doc.createElement("hbox");
    Dom.addClass(scrollPane, "CanvasScrollPane");
    scrollPane.setAttribute("flex", "1");

    var wrapper = doc.createElement("div");
    Dom.addClass(wrapper, "CanvasWrapper");
    wrapper.setAttribute("tabindex", 0);
    scrollPane.appendChild(wrapper);

    var container = doc.createElement("div");
    wrapper.appendChild(container);
    container.style.width = w + "px";
    container.style.height = h + "px";
    Dom.addClass(container, "Canvas");

    var stencilToolbar = new StencilShapeCanvasToolbar().into(wrapper);

    var canvas = null;


    scrollPane.addEventListener("mousedown", function (e) {
        scrollPane._mouseDownAt = e.timeStamp;
    });

    scrollPane.addEventListener("mouseup", function (e) {
        if (!scrollPane._mouseDownAt || (e.timeStamp - scrollPane._mouseDownAt) > 150) return;
        if (!Dom.findParentWithClass(e.target, "CanvasWrapper")) {
            if (!canvas.isSelectingRange && !canvas.isPanning && !canvas.spaceHeld) canvas.selectNone();
        }
    });

    canvas = new Canvas(container, null, scrollPane);

    this.hiddenElementsContainer.appendChild(scrollPane);
    wrapper._canvas = canvas;
    scrollPane._canvas = canvas;
    canvas._wrapper = wrapper;
    canvas._scrollPane = scrollPane;

    stencilToolbar.canvas = canvas;

    canvas.element.addEventListener("p:SizeChanged", function () {
        var w = Math.ceil(canvas.width * canvas.zoom);
        var h = Math.ceil(canvas.height * canvas.zoom);
        container.style.width = w + "px";
        container.style.height = h + "px";
        container.parentNode.style.width = w + "px";
        container.parentNode.style.height = h + "px";
    }, false);

    this._utilCanvas = canvas;
};
const CONFIG_JSONRENDER_FONTS_OVERRIDE_FAMILY = "jsonrender.fonts.force-override-family";
Config.UI_CUSTOM_FONT_FAMILY = Config.define(CONFIG_JSONRENDER_FONTS_OVERRIDE_FAMILY, "FiraSans");

ApplicationPane.prototype.locateShapeDefinition = function (type) {
    if (!type || typeof type !== "string") return null;

    var shapeDef = null;

    // 1. If type contains a colon, it's explicitly namespaced (e.g. "Evolus.iOS:phone" or "dgthanhan.MaterialDesktopMockup:rectangle")
    if (type.indexOf(":") >= 0) {
        shapeDef = CollectionManager.shapeDefinition.locateDefinition(type);
        if (!shapeDef) {
            var shortcut = CollectionManager.shapeDefinition.locateShortcut(type);
            if (shortcut) shapeDef = shortcut.shape;
        }
        if (shapeDef) return shapeDef;

        // If not found with exact namespace, extract local type for fallback
        type = type.substring(type.indexOf(":") + 1);
    }

    // 2. Try default collection (dgthanhan.MaterialDesktopMockup)
    var defaultId = "dgthanhan.MaterialDesktopMockup:" + type;
    shapeDef = CollectionManager.shapeDefinition.locateDefinition(defaultId);
    if (shapeDef) return shapeDef;
    var defaultShortcut = CollectionManager.shapeDefinition.locateShortcut(defaultId);
    if (defaultShortcut) return defaultShortcut.shape;

    // 3. Search across all loaded/installed collections (visible first, then others)
    var collections = (CollectionManager.shapeDefinition && CollectionManager.shapeDefinition.collections) || [];
    var visibleCols = [];
    var otherCols = [];
    for (var i = 0; i < collections.length; i++) {
        var c = collections[i];
        if (!c) continue;
        var isVis = typeof CollectionManager.isCollectionVisible === "function" ? CollectionManager.isCollectionVisible(c) : (c.visible !== false);
        if (isVis) visibleCols.push(c);
        else otherCols.push(c);
    }
    var orderedCols = visibleCols.concat(otherCols);

    for (var j = 0; j < orderedCols.length; j++) {
        var col = orderedCols[j];
        if (!col || !col.id) continue;
        var testId = col.id + ":" + type;
        shapeDef = CollectionManager.shapeDefinition.locateDefinition(testId);
        if (shapeDef) return shapeDef;

        var sc = CollectionManager.shapeDefinition.locateShortcut(testId);
        if (sc) return sc.shape;
    }

    // 4. Case-insensitive local ID search across all collections
    var lowerType = type.toLowerCase();
    for (var k = 0; k < orderedCols.length; k++) {
        var col2 = orderedCols[k];
        if (!col2 || !col2.shapeDefs) continue;
        for (var item in col2.shapeDefs) {
            var def = col2.shapeDefs[item];
            if (!def) continue;
            var localId = def.id;
            if (localId && localId.indexOf(":") >= 0) {
                localId = localId.substring(localId.indexOf(":") + 1);
            }
            if (localId && localId.toLowerCase() === lowerType) {
                return (def.constructor === Shortcut || def.shape) ? (def.shape || def) : def;
            }
        }
    }

    return null;
};

ApplicationPane.prototype.loadDesignFromObject = async function (design, alsoOpenAsDocument, pageTitle) {
    let canvas = null;
    let resolvedTitle = pageTitle || (design && (design.pageTitle || design.pageName || design.title || design.name || (design.canvas && (design.canvas.pageTitle || design.canvas.pageName || design.canvas.title || design.canvas.name))));
    if (!resolvedTitle) {
        if (this.controller && this.controller.doc && Array.isArray(this.controller.doc.pages)) {
            resolvedTitle = "Page " + (this.controller.doc.pages.length + 1);
        } else {
            resolvedTitle = "Page 1";
        }
    }

    if (alsoOpenAsDocument) {
        if (this.controller.doc) {
            var size = this.getPreferredCanvasSize();
            var options = {
                name: resolvedTitle,
                width: design.canvas.width,
                height: design.canvas.height,
                backgroundPageId: null,
                backgroundColor: null,
                note: "",
                parentPageId: null,
                activateAfterCreate: "activatePage"
            };

            var page = this.controller.newPage(options);
        } else {
            await new Promise((resolve, reject) => {
                this.documentHandler.newDocument({ skipFontReload: true }, resolve);
            });
            await sleep(300);
            if (this.controller && this.controller.activePage) {
                this.controller.updatePageProperties(this.controller.activePage, {
                    name: resolvedTitle,
                    width: design.canvas?.width || this.controller.activePage.width,
                    height: design.canvas?.height || this.controller.activePage.height
                });
            }
        }

        canvas = this.activeCanvas;
    } else {
        canvas = this._utilCanvas;
    }
    canvas.selectNone();
    Dom.empty(canvas.drawingLayer);

    if (design.canvas?.backgroundColor) canvas.setBackgroundColor(Color.fromString(design.canvas.backgroundColor));
    if (design.canvas?.width && design.canvas?.height) canvas.setSize(design.canvas.width, design.canvas.height);

    let overrideFontFamily = Config.get(CONFIG_JSONRENDER_FONTS_OVERRIDE_FAMILY, "");
    let self = this;

    let insertRecursive = async (children, x, y) => {
        if (!Array.isArray(children)) return;
        for (let child of children) {
            if (!child) continue;
            if (child.type == "@group") {
                await insertRecursive(child.children, x + (child.x || 0), y + (child.y || 0));
            } else {
                let shapeDef = self.locateShapeDefinition(child.type);
                if (!shapeDef) {
                    console.error("Ignoring unknown element: " + child.type);
                    continue; // Skip unknown element without aborting sibling traversal
                }

                let valueMap = {};
                for (let k in child.properties) {
                    let pdef = shapeDef.getProperty(k);
                    if (!pdef || !pdef.type) {
                        continue;
                    }
                    const valueLiteral = child.properties[k];
                    let value = pdef.type.fromString(valueLiteral);

                    if (value instanceof ImageData) {
                        resolveImageData(value);
                    }

                    // TODO: fix font handling
                    if (overrideFontFamily && value instanceof Font) {
                        value.family = overrideFontFamily;
                        if (value.weight == "medium") value.weight = "500";
                    }
                    valueMap[k] = {
                        initialValue: value
                    };
                }

                canvas.insertShapeImpl_(shapeDef, null, valueMap);
                canvas.currentController.moveBy(x + (child.x || 0), y + (child.y || 0), true);
            }
        }
    };

    await insertRecursive(design.elements, 0, 0);

    await sleep(100);
    canvas.invalidateEditors();
    canvas.selectNone();
    canvas._saveMemento("Loading design");

    return canvas;
};

const jsonRenderMutex = new Mutex();

ApplicationPane.prototype.convertDesignJSONToImage = async function (json, useSVG, alsoOpenAsDocument, pageTitle) {
    const release = await jsonRenderMutex.acquire();
    defaultIndicator.busy("Handling remote rendering request...");

    if (!alsoOpenAsDocument) this._useUtilityDocumentHandler = true;

    try {
        if (!alsoOpenAsDocument) this._utilityDocumentHandler.resetTempDir();
        return await this._convertDesignJSONToImageImpl(json, useSVG, alsoOpenAsDocument, pageTitle);
    } finally {
        if (!alsoOpenAsDocument) this._useUtilityDocumentHandler = false;
        defaultIndicator.done();
        release();
    }
}
ApplicationPane.prototype._convertDesignJSONToImageImpl = async function (json, useSVG, alsoOpenAsDocument, pageTitle) {
    let design = JSON.parse(json);
    let resolvedTitle = pageTitle || (design && (design.pageTitle || design.pageName || design.title || design.name || (design.canvas && (design.canvas.pageTitle || design.canvas.pageName || design.canvas.title || design.canvas.name))));
    let canvas = await this.loadDesignFromObject(design, alsoOpenAsDocument, resolvedTitle);
    await sleep(200);

    let size = canvas.getSize();

    let page = {
        name: resolvedTitle || "design",
        width: size.width,
        height: size.height,
        canvas: canvas
    };

    if (useSVG) {
        let svgDOM = this.controller.getPageSVG(page);
        return Controller.serializer.serializeToString(svgDOM);
    } else {
        var options = {};
        if (design.canvas?.backgroundColor) {
            options.backgroundColor = design.canvas?.backgroundColor;
        }

        let tempFilePath = Local.newTempFile("design-render", "png");

        await (new Promise((resolve, reject) => {
            this.rasterizer.rasterizePageToFile(page, tempFilePath.name, resolve, undefined, false, options);
        }));

        return tempFilePath.name;
    }
};
ApplicationPane.SUPPORTED_ICON_TYPES = {
    cmdi: "icons.CommunityMaterialIcons",
    bootstrap: "bootstrapOfficalIcons",
    fa: "fontawesomeIcons",
    glow: "glowIcons",
    herooutline: "heroiconsOutlineIcons",
    herosolid: "heroiconsSolidIcons",
    lucide: "lucideIcons",
    mingcute: "mingCuteIcons",
    tablerfilled: "tablerFilledIcons",
    tableroutline: "tablerOutlineIcons"
};
ApplicationPane.prototype.getIconList = async function (iconSetType) {
    let collectionId = ApplicationPane.SUPPORTED_ICON_TYPES[iconSetType];
    if (!collectionId) return [];

    let collection = CollectionManager.findCollection(collectionId);
    let found = null;
    for (let resource of collection.RESOURCE_LIST) {
        if (resource.type != "svg") continue;
        let fp = path.join(collection.installDirPath, resource.prefix);
        if (fs.existsSync(fp)) {
            found = fp;
            break;
        }
    }

    if (!found) return [];
    return new Promise((resolve, reject) => {
        fs.readdir(found, (error, names) => {
            if (error) {
                reject(error);
            } else {
                resolve(names.filter(n => n.endsWith(".svg")).map(n => n.replace(/\.svg$/, "")));
            }
        });
    });
};

function resolveImageData(value) {
    if (!value.data) return;

    let ow = value.w;
    let oh = value.h;

    if (ow == 0 || oh == 0) return;

    if (value.data.startsWith(ImageData.SVG_IMAGE_DATA_PREFIX)) {
        try {
            let svg = value.getDataAsXML();
            fixImageImageSize(value, svg);
        } catch (e) {
            console.error(e);
        }
    }

    function fixImageImageSize(value, svg) {
        let svgNode = domParser.parseFromString(svg, "text/xml").documentElement;
        
        let viewBox = svgNode.getAttribute("viewBox");
        
        let m = viewBox?.match ? viewBox.match(/^\s*[0-9\.]+\s+[0-9\.]+\s+([0-9\.]+)\s+([0-9\.]+)\s*$/) : null;
        if (m) {
            value.w = Math.round(parseFloat(m[1]));
            value.h = Math.round(parseFloat(m[2]));
            if (value.w != ow || value.h != oh) console.log("Fix w/h using viewBox", viewBox);
        } else {
            let w = svgNode.getAttribute("width");
            let h = svgNode.getAttribute("height");
            if (w && h) {
                value.w = parseInt(w, 10);
                value.h = parseInt(h, 10);

                if (value.w != ow || value.h != oh) console.log("Fix w/h using width/height", { w, h });
            }
        }
    }
}

