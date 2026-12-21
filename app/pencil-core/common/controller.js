function Controller(canvasPool, applicationPane) {
    this.canvasPool = canvasPool;
    this.applicationPane = applicationPane;
    this.activePageLoading = false;
    this.pendingThumbnailerMap = {};
    this._modified = false;
    Object.defineProperty(this, "modified", {
        get: function () {
            return this._modified;
        },
        set: function (value) {
            this._modified = value;
            this.applicationPane.updateDocumentTitle();
        }
    });
    var thiz = this;
    this.canvasPool.canvasContentModifiedListener = function (canvas) {
        thiz.handleCanvasModified(canvas);
    };

    Controller._instance = this;
}

Controller.parser = new DOMParser();
Controller.serializer = new XMLSerializer();

Controller.SUB_THUMBNAILS = "thumbnails";
Controller.SUB_REFERENCE = "refs";
Controller.THUMBNAIL_SIZE = 256;

Controller.prototype.makeSubDir = function (sub) {
    const fs = require("fs");
    var fullPath = path.join(Pencil.documentHandler.tempDir.name, sub);
    try {
        fs.mkdirSync(fullPath);
    } catch(e) {
        if ( e.code != 'EEXIST' ) throw e;
    }
    return fullPath;
};
Controller.prototype.getDocumentName = function () {
    return this.documentPath ? path.basename(this.documentPath).replace(/\.[a-z]+$/, "") : "* Unsaved document";
};
// Controller.prototype.newDocument = function () {
//     var thiz = this;
//
//     function create() {
//         thiz.resetDocument();
//         thiz.sayControllerStatusChanged();
//         FontLoader.instance.loadFonts();
//
//         // thiz.sayDocumentChanged();
//         setTimeout(function () {
//             var size = thiz.applicationPane.getPreferredCanvasSize();
//             var page = thiz.newPage("Untitled Page", size.w, size.h, null, null, "", null, "activatePage");
//             thiz.modified = false;
//         }, 50);
//     };
//
//     if (this.modified) {
//         this.confirmAndSaveDocument(create);
//         return;
//     }
//     create();
// };
Controller.prototype.confirmAndclose = function (onClose) {
    var handler = function () {
        if (Pencil.documentHandler.tempDir) Pencil.documentHandler.tempDir.removeCallback();
        Pencil.documentHandler.tempDir = null;
        this.doc = null;
        this.modified = false;

        this.sayControllerStatusChanged();
        ShapeTestCanvasPane._instance.quitTesting();

        if (StencilCollectionBuilder.activeCollectionInfo) {
            StencilCollectionBuilder.cleanup();
            CollectionManager.reloadActiveBuilderCollection();
        }

        if (onClose) onClose();
    }.bind(this);

    if (!this.doc || !this.modified) {
        handler();
    } else {
        Pencil.documentHandler.confirmAndSaveDocument(handler);
    }
}
// Controller.prototype.resetDocument = function () {
//     if (Pencil.documentHandler.tempDir) Pencil.documentHandler.tempDir.removeCallback();
//     Pencil.documentHandler.tempDir = tmp.dirSync({ keep: false, unsafeCleanup: true });
//
//     this.doc = new PencilDocument();
//     this.doc.name = "";
//     this.documentPath = null;
//     this.canvasPool.reset();
//     this.activePage = null;
//     this.documentPath = null;
//     this.pendingThumbnailerMap = null;
//
//     this.applicationPane.pageListView.currentParentPage = null;
//     FontLoader.instance.setDocumentRepoDir(path.join(Pencil.documentHandler.tempDir.name, "fonts"));
// };
Controller.prototype.findPageById = function (id) {
    for (var i in this.doc.pages) {
        if (this.doc.pages[i].id == id) return this.doc.pages[i];
    }

    return null;
};
Controller.prototype.findPageByFid = function (fid) {
    for (var i in this.doc.pages) {
        if (this.doc.pages[i].fid == fid) return this.doc.pages[i];
    }

    return null;
};
Controller.prototype.findPageByName = function (name) {
    for (var i in this.doc.pages) {
        if (this.doc.pages[i].name == name) return this.doc.pages[i];
    }

    return null;
};
Controller.prototype.newPage = function (options) {
    if (!options) options = {};

    var name = options.name || "Untitled Page";
    var width = options.width || 100;
    var height = options.height || 100;
    var backgroundPageId = options.backgroundPageId || null;
    var backgroundColor = options.backgroundColor || null;
    var note = options.note || "";
    var parentPageId = options.parentPageId || null;
    var activateAfterCreate = options.activateAfterCreate || false;
    var copyBackgroundLinks = options.copyBackgroundLinks || false;

    var id = Util.newUUID();
    var pageFileName = "page_" + id + ".xml";

    var page = new Page(this.doc);
    page.name = name;
    page.width = width;
    page.height = height;
    if (backgroundColor) {
        page.backgroundColor = backgroundColor;
    }
    page.note = note;
    page.id = id;
    page.pageFileName = pageFileName;
    page.parentPageId = parentPageId;
    if (backgroundPageId) {
        page.backgroundPageId = backgroundPageId;
        page.backgroundPage = this.findPageById(backgroundPageId);
        page.copyBackgroundLinks = copyBackgroundLinks;
    }

    page.canvas = null;
    page.scrollTop = null;
    page.scrollLeft = null;
    page.zoom = null;

    page.tempFilePath = path.join(Pencil.documentHandler.tempDir.name, pageFileName);
    page.invalidatedAfterLoad = true;

    this.serializePage(page, page.tempFilePath);
    this.doc.pages.push(page);

    page.parentPage = null;
    if (parentPageId) {
        var parentPage = this.findPageById(parentPageId);
        if (parentPage) {
            if (!parentPage.children) parentPage.children = [];
            parentPage.children.push(page);
            page.parentPage = parentPage;
        }
    }

    this.invalidateBitmapFilePath(page);
    if (activateAfterCreate) this.activatePage(page);
    this.sayDocumentChanged();

    return page;
};

Controller.prototype.duplicatePage = function (pageIn, onDone) {
    var page = pageIn;
    var name = page.name + " (1)";
    var width = page.width;
    var height = page.height;
    var backgroundPageId;
    var copyBackgroundLinks = false;
    if(page.backgroundPage) {
        backgroundPageId = page.backgroundPage.id;
        copyBackgroundLinks = page.copyBackgroundLinks || false;
    }
    var backgroundColor;
    if (page.backgroundColor) {
         backgroundColor = page.backgroundColor;
    }
    var parentPageId = page.parentPage && page.parentPage.id;
    var note = page.note;

    var seed = 2;
    while (this.findPageByName(name)) {
        name = page.name  + " (" + seed + ")";
        seed ++;
    };

    var options = {
        name: name,
        width: width,
        height: height,
        backgroundPageId: backgroundPageId,
        backgroundColor: backgroundColor,
        note: note,
        parentPageId: parentPageId,
        copyBackgroundLinks: copyBackgroundLinks,
        activateAfterCreate: false
    };

    var newPage = this.newPage(options);
    newPage.canvas = null;

    // retrieve new page
    this.retrievePageCanvas(newPage);

    // retrieve page
    if(!page.canvas) {
        this.retrievePageCanvas(page, newPage);
    }

    for (var i = 0; i < page.canvas.drawingLayer.childNodes.length; i++) {
        var node = page.canvas.drawingLayer.childNodes[i];
        newPage.canvas.drawingLayer.appendChild(newPage.canvas.ownerDocument.importNode(node, true));
        Dom.renewId(node);
    }
    newPage.canvas.careTaker.reset();

    if (this.activePage && this.activePage.id != page.id) {
        this.swapOut(page);
    }

    newPage.invalidatedAfterLoad = true;

    this.updatePageThumbnail(newPage, function() {
        onDone(newPage);
    });

    this.sayDocumentChanged();

};

Controller.prototype.serializeDocument = function (onDone) {
    this.doc.properties.activeId = this.activePage.id;
    var dom = this.doc.toDom();
    var xml = Controller.serializer.serializeToString(dom);
    var outputPath = path.join(Pencil.documentHandler.tempDir.name, "content.xml");
    fs.writeFileSync(outputPath, xml, "utf8");

    var index = -1;
    var thiz = this;

    var embeddableFontFaces = [];
    var refResourceIds = [];

    function postProcess() {
        if (embeddableFontFaces.length > 0) {
            //console.log("Fonts to embed:", embeddableFontFaces);
            FontLoader.instance.embedToDocumentRepo(embeddableFontFaces);
        }

        thiz.registeredResourceIds = refResourceIds;
    }

    function next() {
        index ++;
        if (index >= thiz.doc.pages.length) {
            postProcess();
            if (onDone) onDone();
            return;
        }
        var page = thiz.doc.pages[index];

        //serialize the page only when the page is in memory
        if (page.canvas) {
            thiz.serializePage(page, page.tempFilePath);
        }

        var resourceReferences = thiz.findResourceReferences(page);

        var pageEmbeddableFontFaces = resourceReferences.fontFaces;
        if (pageEmbeddableFontFaces) {
            pageEmbeddableFontFaces.forEach(function (face) {
                if (embeddableFontFaces.indexOf(face) < 0) embeddableFontFaces.push(face);
            });
        }
        var pageRefResourceIds = resourceReferences.resourceIds;
        if (pageRefResourceIds) {
            pageRefResourceIds.forEach(function (id) {
                if (refResourceIds.indexOf(id) < 0) refResourceIds.push(id);
            });
        }

        if (page.lastModified
            && (!page.thumbCreated || page.lastModified.getTime() > page.thumbCreated.getTime())) {
            if (thiz.pendingThumbnailerMap[page.id]) {
                var pending = thiz.pendingThumbnailerMap[page.id];
                window.clearTimeout(pending);
                thiz.pendingThumbnailerMap[page.id] = null;
            }
            thiz.updatePageThumbnail(page, next);
        } else {
            next();
        }
    };
    next();
};

Controller.prototype.countResourceReferences = function (page) {
    var result = {
        fontFaces: {},
        resources: {}
    };

    var contextNode = null;
    if (page.canvas) {
        contextNode = page.canvas.drawingLayer;
    } else {
        var dom = Controller.parser.parseFromString(fs.readFileSync(page.tempFilePath, "utf8"), "text/xml");
        contextNode = Dom.getSingle("/p:Page/p:Content", dom);
    }

    Dom.workOn(".//svg:g[@p:type='Shape']", contextNode, function (node) {
        var defId = node.getAttributeNS(PencilNamespaces.p, "def");
        var def = CollectionManager.shapeDefinition.locateDefinition(defId);

        Dom.workOn("./p:metadata/p:property", node, function (propNode) {
            var name = propNode.getAttribute("name");
            var value = propNode.textContent;

            if (value && value.match(/^[0-9\,\-]+ref:\/\//)) {
                var imageData = ImageData.fromString(value);
                if (!imageData || !imageData.data) {
                    console.error("Invalid image data for value: ", value);
                    return;
                }

                var id = ImageData.refStringToId(imageData.data);
                if (!id) {
                    console.error("Unable to parse refId from data: ", imageData.data);
                    return;
                }

                var holders = result.resources[id] || [];
                holders.push(node);
                result.resources[id] = holders;

                return;
            }

            if (def) {
                var propDef = def.getProperty(name);

                if (propDef && propDef.type == Font) {
                    var font = Font.fromString(value);
                    if (!font) return;

                    var holders = result.fontFaces[font.family] || [];
                    if (holders.length || FontLoader.instance.isFontExisting(font.family)) {
                        holders.push(node);
                    }
                    result.fontFaces[font.family] = holders;

                    return;
                }
            }
        });
    });

    return result;
};
Controller.prototype.findResourceReferences = function (page) {
    var refs = this.countResourceReferences(page);


    return {
        fontFaces: Object.keys(refs.fontFaces),
        resourceIds: Object.keys(refs.resources)
    };
};
Controller.prototype.getResourceReferences = function (resourceId, pages) {
    if (!pages) pages = this.doc.pages;
    else if (!Array.isArray(pages)) pages = [pages];

    var result = {
        fontFaces: {},
        resources: {}
    };
    function appendRef(overall, refs) {
        for (var k in refs) {
            var ri = overall[k] || {
                total: 0,
                references: []
            };
            var holders = refs[k];
            var n = holders ? holders.length : 0;
            ri.total += n;
            ri.references.push({"count": n, "page": page, "holders": holders});

            overall[k] = ri;
        }
        return overall;
    };
    for (var i = 0; i < pages.length; i++) {
        var page = pages[i];
        var refs = this.countResourceReferences(page);

        result.fontFaces = appendRef(result.fontFaces, refs.fontFaces);
        result.resources = appendRef(result.resources, refs.resources);
    }

    return resourceId ? (result.resources[resourceId] || result.fontFaces[resourceId]) : result;
};

// Controller.prototype.openDocument = function (callback) {
//     var thiz = this;
//     function handler() {
//         ApplicationPane._instance.busy();
//         dialog.showOpenDialog({
//             title: "Open pencil document",
//             defaultPath: Config.get("document.open.recentlyDirPath", null) || os.homedir(),
//             filters: [
//                 { name: "Stencil files", extensions: ["epz", "ep"] }
//             ]
//
//         }, function (filenames) {
//             ApplicationPane._instance.unbusy();
//             if (!filenames || filenames.length <= 0) return;
//             Config.set("document.open.recentlyDirPath", path.dirname(filenames[0]));
//             this.loadDocument(filenames[0], callback);
//         }.bind(thiz));
//     };
//
//     if (this.modified) {
//         this.confirmAndSaveDocument(handler);
//         return;
//     }
//
//     handler();
// };
Controller.prototype.invalidateContentNode = function (node, onDoneCallback) {
    var invalidateTasks = [];
    var invalidationIndex = -1;


    function createInvalidationTask(type, name, propertyNode) {
        return function (__callback) {
            var value = type.fromString(propertyNode.textContent);
            type.invalidateValue(value, function (invalidatedValue, error) {
                if (invalidatedValue) {
                    Shape.storePropertyToNode(name, invalidatedValue, propertyNode);
                }
                __callback();
            });
        };
    }

    function runNextValidation(callback) {
        invalidationIndex ++;
        if (invalidationIndex >= invalidateTasks.length) {
            callback();
            return;
        }
        var task = invalidateTasks[invalidationIndex];
        task(function () {
            runNextValidation(callback);
        });
    }

    Dom.workOn("//svg:g[@p:type='Shape']", node, (shapeNode) => {
        var defId = shapeNode.getAttributeNS(PencilNamespaces.p, "def");
        var def = CollectionManager.shapeDefinition.locateDefinition(defId);

        if (def) {
            Dom.workOn("./p:metadata/p:property", shapeNode, function (propertyNode) {
                var name = propertyNode.getAttribute("name");
                var propertyDef = def.propertyMap[name];
                if (!propertyDef || !propertyDef.type.invalidateValue) return;
                var type = propertyDef.type;

                invalidateTasks.push(createInvalidationTask(type, name, propertyNode));

            });
        } else {
            // Adhoc invalidation for rasterized image reference from within missing shapes
            this.invalidateBrokenImageRefs(shapeNode);
        }

    });


    runNextValidation(onDoneCallback);
};

Controller.prototype.invalidateBrokenImageRefs = function (contentNode) {
    Dom.workOn(".//html:img", contentNode, function (imgNode) {
        var src = imgNode.getAttribute("src");
        if (!src) return;
        if (!src.match(/^file:\/\/([^\?]+)(\?.+)?$/)) return;
        var filePath = RegExp.$1;
        if (!filePath.match(/^.*\/refs\/([^\/]+)$/)) return;
        var refId = RegExp.$1;

        var realFilePath = filePath;
        if (process.platform == "win32") {
            realFilePath = filePath.replace(/\//g, "\\");
            if (realFilePath.match(/^\\(.*)$/)) realFilePath = RegExp.$1;
        }

        if (fs.existsSync(realFilePath)) return;
        var realFilePath = this.refIdToFilePath(refId);
        if (!fs.existsSync(realFilePath)) return;
        var url = this.refIdToUrl(refId);
        imgNode.setAttribute("src", url);
    }.bind(this));
};

Controller.THUMB_CACHE_DIR = "thumbs";
Controller.getThumbCacheDir = function () {
    return Config.getDataFilePath(Controller.THUMB_CACHE_DIR);
};

try {
    fs.mkdirSync(Controller.getThumbCacheDir());
} catch(e) {
    if ( e.code != 'EEXIST' ) throw e;
}

Controller.prototype.getCurrentDocumentThumbnail = function () {
    if (!this.doc || !this.doc.pages) return null;
    var firstThumbnailPath = null;

    for (var i = 0; i < this.doc.pages.length; i ++) {
        var page = this.doc.pages[i];
        if (page.thumbPath) {
            try {
                fs.accessSync(page.thumbPath, fs.F_OK);
                firstThumbnailPath = page.thumbPath;
                break;
            } catch (e) {
            }
        }
    }

    if (!firstThumbnailPath) return null;

    var thumbPath = path.join(Controller.getThumbCacheDir(), Util.newUUID() + ".png");
    fs.createReadStream(firstThumbnailPath).pipe(fs.createWriteStream(thumbPath));

    return thumbPath;
};
Controller.prototype.addRecentFile = function (filePath, thumbPath) {
    // Recent documents (Windows & OS X)
    Pencil.app.addRecentDocument(filePath);

    var files = Config.get("recent-documents");
    if (!files) {
        files = [filePath];
    } else {
        for (var i = 0; i < files.length; i ++) {
            if (files[i] == filePath) {
                //remove it
                files.splice(i, 1);
                break;
            }
        }
        files.unshift(filePath);
        if (files.length > 8) {
            files.splice(files.length - 1, 1);
        }
    }

    var thumbs = Config.get("recent-documents-thumb-map");
    if (!thumbs) thumbs = {};

    var newThumbs = {};
    var usedPaths = [];
    files.forEach(function (file) {
        if (file == filePath) {
            newThumbs[file] = thumbPath;
        } else {
            newThumbs[file] = thumbs[file] || null;
        }

        var p = newThumbs[file];
        if (p) usedPaths.push(p);
    });

    //cleanup unused thumb cache
    var cacheDir = Controller.getThumbCacheDir();
    var names = fs.readdirSync(cacheDir);
    names.forEach(function (name) {
        var p = path.join(cacheDir, name);
        if (usedPaths.indexOf(p) < 0) {
            try {
                fs.unlinkSync(p);
            } catch (e) {
            }
        }
    });

    Config.set("recent-documents", files);
    Config.set("recent-documents-thumb-map", newThumbs);
};
Controller.prototype.removeRecentFile = function (filePath) {
    var files = Config.get("recent-documents");
    if (files) {
        for (var i = 0; i < files.length; i ++) {
            if (files[i] == filePath) {
                //remove it
                files.splice(i, 1);
                break;
            }
        }
    }
    Config.set("recent-documents", files);

    Pencil.app.clearRecentDocuments();
    files.forEach(function(f) {
        Pencil.app.addRecentDocument(f);
    });
};

Controller.createPagePropertiesNode = function (dom, page) {
    var propertyContainerNode = dom.createElementNS(PencilNamespaces.p, "p:Properties");

    for (var i in Page.PROPERTIES) {
        var name = Page.PROPERTIES[i];
        if (!page[name]) continue;
        var propertyNode = dom.createElementNS(PencilNamespaces.p, "p:Property");
        propertyContainerNode.appendChild(propertyNode);

        propertyNode.setAttribute("name", name);
        propertyNode.appendChild(dom.createTextNode(page[name] && page[name].toString() || page[name]));
    }
    return propertyContainerNode;
};
Controller.serializePageToDom = function (page, noContent) {
    var dom = Controller.parser.parseFromString("<p:Page xmlns:p=\"" + PencilNamespaces.p + "\"></p:Page>", "text/xml");
    dom.documentElement.appendChild(Controller.createPagePropertiesNode(dom, page));

    // for old format .ep file
    if (page._contentNode) {
        dom.documentElement.appendChild(page._contentNode);
    } else if (!noContent) {
        var content = dom.createElementNS(PencilNamespaces.p, "p:Content");
        dom.documentElement.appendChild(content);

        if (page.canvas) {
            if (page.canvas) {
                var node = dom.importNode(page.canvas.drawingLayer, true);
                while (node.hasChildNodes()) {
                    var c = node.firstChild;
                    node.removeChild(c);
                    content.appendChild(c);
                }
            }
        } else {
            var svg = document.createElementNS(PencilNamespaces.svg, "svg");
            svg.setAttribute("width", "" + page.width  + "px");
            svg.setAttribute("height", "" + page.height  + "px");
            try {
                var dom2 = Controller.parser.parseFromString(fs.readFileSync(page.tempFilePath, "utf8"), "text/xml");
                var content2 = Dom.getSingle("/p:Page/p:Content", dom2);
                while (content2.hasChildNodes()) {
                    var c = content2.firstChild;
                    content2.removeChild(c);
                    svg.appendChild(c);
                }

            } catch (e) {

            }

            var offScreenCanvas = new OffScreenCanvas(svg);
            offScreenCanvas.invalidateAll();

            while (svg.hasChildNodes()) {
                var c = svg.firstChild;
                svg.removeChild(c);
                content.appendChild(c);
            }
        }
    }

    return dom;
};
Controller.prototype.serializePageProperties = function (page) {
    var dom = Controller.parser.parseFromString(fs.readFileSync(page.tempFilePath, "utf8"), "text/xml");
    dom.documentElement.replaceChild(Controller.createPagePropertiesNode(dom, page), Dom.getSingle("/p:Page/p:Properties", dom));
    fs.writeFileSync(page.tempFilePath, Controller.serializer.serializeToString(dom), "utf8");
};
Controller.prototype.serializePage = function (page, outputPath) {
    var dom = Controller.serializePageToDom(page);

    var xml = Controller.serializer.serializeToString(dom);
    fs.writeFileSync(outputPath, xml, "utf8");
};

Controller.prototype.getPageSVG = function (page) {
    var svg = document.createElementNS(PencilNamespaces.svg, "svg");
    svg.setAttribute("width", "" + page.width  + "px");
    svg.setAttribute("height", "" + page.height  + "px");

    if (page.canvas) {
        if (!page.invalidatedAfterLoad) {
            this.invalidatePageContent(page);
            page.invalidatedAfterLoad = true;
        }

        var node = page.canvas.drawingLayer.cloneNode(true);
        while (node.hasChildNodes()) {
            var c = node.firstChild;
            node.removeChild(c);
            svg.appendChild(c);
        }
    } else {
        var dom = Controller.parser.parseFromString(fs.readFileSync(page.tempFilePath, "utf8"), "text/xml");
        var content = Dom.getSingle("/p:Page/p:Content", dom);
        while (content.hasChildNodes()) {
            var c = content.firstChild;
            content.removeChild(c);
            svg.appendChild(c);
        }

        var offScreenCanvas = new OffScreenCanvas(svg);
        offScreenCanvas.invalidateAll();
    }
    return svg;
};
Controller.prototype.swapOut = function (page) {
    if (!page.canvas) throw "Invalid page state. Unable to swap out un-attached page";
    this.serializePage(page, page.tempFilePath);
    page.careTakerTempFile = tmp.fileSync({postfix: ".xml", keep: false});
    page.canvas.careTaker.saveState(page.careTakerTempFile.name);
    page.canvasState = this.canvasPool.getCanvasState(page.canvas);

    this.canvasPool.return(page.canvas);
    page.canvas = null;
    page.lastUsed = null;
};
Controller.prototype.swapIn = function (page, canvas) {
    if (page.canvas) throw "Invalid page state. Unable to swap in attached page.";

    var dom = Controller.parser.parseFromString(fs.readFileSync(page.tempFilePath, "utf8"), "text/xml");
    var content = Dom.getSingle("/p:Page/p:Content", dom);

    Dom.empty(canvas.drawingLayer);
    if (content) {
        while (content.hasChildNodes()) {
            var c = content.firstChild;
            content.removeChild(c);
            canvas.drawingLayer.appendChild(c);
        }
    }
    if (page.careTakerTempFile) {
        canvas.careTaker.loadState(page.careTakerTempFile.name);
        page.careTakerTempFile.removeCallback();
        page.careTakerTempFile = null;

        var size = canvas.careTaker.getCurrentSize();
        canvas.width = size.width;
        canvas.height = size.height;
    } else {
        canvas.width = page.width;
        canvas.height = page.height;
        canvas.careTaker.reset();
    }

    var canvasState = {"scrollTop": page.scrollTop ? page.scrollTop : 0, "scrollLeft": page.scrollLeft ? page.scrollLeft : 0, "zoom": page.zoom ? page.zoom : 1};
    canvas.setCanvasState(canvasState);

    page.canvas = canvas;
    canvas.page = page;

    if (!page.invalidatedAfterLoad) {
        this.invalidatePageContent(page, function () {
            canvas.careTaker.reset();
        });
        page.invalidatedAfterLoad = true;
    }
} ;

Controller.prototype.updateCanvasState = function () {
    if (this.activePage && this.activePage.canvas) {
        var canvasStateTemp = this.activePage.canvas.getCanvasState();
        this.activePage.scrollTop = canvasStateTemp.scrollTop;
        this.activePage.scrollLeft = canvasStateTemp.scrollLeft;
        this.activePage.zoom = canvasStateTemp.zoom;
    }
}

Controller.prototype.activatePage = function (page) {
    if (page == null || this.activePage && page.id == this.activePage.id) return;

    this.activePageLoading = true;

    this.updateCanvasState();

    this.retrievePageCanvas(page);

    this.canvasPool.show(page.canvas);

    this.ensurePageCanvasBackground(page);

    // The size differs only when the page was resized while it was not shown.
    if (page.canvas.width != page.width || page.canvas.height != page.height) {
        page.canvas.setSize(page.width, page.height);
    } else {
        page.canvas.snappingHelper.rebuildSnappingGuide();
    }
    page.lastUsed = new Date();
    this.activePage = page;
    page.canvas._sayTargetChanged();
    this.activePageLoading = false;
    // this.sayDocumentChanged();
};
Controller.prototype.ensurePageCanvasBackground = function (page) {
    if (!page.canvas) return;

    if (page.backgroundPage) {
        var backgroundPage = page.backgroundPage;
        Pencil.rasterizer.getPageBitmapFile(backgroundPage, function (filePath) {
            page.canvas.setBackgroundImageData({
                url: ImageData.filePathToURL(filePath),
                width: backgroundPage.width,
                height: backgroundPage.height
            }, false);
        });
        page.canvas.setBackgroundColor(null);
    } else if (page.backgroundColor) {
        page.canvas.setBackgroundColor(page.backgroundColor);
        page.canvas.setBackgroundImageData(null, false);
    } else {
        page.canvas.setBackgroundColor(null);
        page.canvas.setBackgroundImageData(null, false);
    }
};
Controller.prototype.invalidatePageContent = function (page, callback) {
    if (!page || !page.canvas) {
        if (callback) callback();
        return;
    }

    page.canvas.invalidateAll(function () {
        var children = [];
        while (page.canvas.drawingLayer.hasChildNodes()) {
            var c = page.canvas.drawingLayer.firstChild;
            children.push(c);
            page.canvas.drawingLayer.removeChild(c);
        }

        Dom.empty(page.canvas.drawingLayer);

        while (children.length > 0) {
            var c = children.shift();
            page.canvas.drawingLayer.appendChild(c);
        }

        if (callback) callback();
    });

    this.invalidateBrokenImageRefs(page.canvas.drawingLayer);
};
/*
 * Pages can be attached without being activated (MCP tools read and edit background pages), so
 * every attach stamps lastUsed; otherwise such pages hold a pooled canvas that can never be
 * swapped out. The active page is never evicted while another page is being attached: its
 * canvas is the one on screen, and handing it to another page would leave activePage pointing
 * at a canvas that shows different content. activatePage() changes activePage only after this
 * call, so during a page switch the outgoing page is protected too and one of the other pooled
 * pages is swapped out instead.
 */
Controller.prototype.retrievePageCanvas = function (page, newPage) {
    if (!page.canvas) {
        if (!this.canvasPool.available()) {
            var lruPage = null;
            for (var i = 0; i < this.doc.pages.length; i ++) {
                var p = this.doc.pages[i];
                if (!p.canvas || p == newPage || p == this.activePage) continue;
                if (!lruPage || p.lastUsed.getTime() < lruPage.lastUsed.getTime()) {
                    lruPage = p;
                }
            }
            if (!lruPage) throw "Invalid state. Unable to find LRU page to swap out";
            this.swapOut(lruPage);
        }

        var canvas = this.canvasPool.obtain();
        this.swapIn(page, canvas);
    }
    page.lastUsed = new Date();
};
Controller.prototype.deletePage = function (page) {
    if (page.canvas) this.canvasPool.return(page.canvas);

    //Delete page from parent
    var parentPage = page.parentPage;
    if (parentPage) {
        var index = parentPage.children.indexOf(page);
        parentPage.children.splice(index, 1);
    }

    //Delete page from children
    if (page.children) {
        for( var i in page.children) {
            if (parentPage) {
                page.children[i].parentPage = parentPage;
                page.children[i].parentPageId = parentPage.id;
                parentPage.children.push(page.children[i]);
            } else {
                page.children[i].parentPage = null;
                page.children[i].parentPageId = null;
            }
        }
    }

    //Delete page from List pages
    var i = this.doc.pages.indexOf(page);
    this.doc.pages.splice(i, 1);

    fs.unlinkSync(page.tempFilePath);
    if (page.thumbPath && fs.existsSync(page.thumbPath)) fs.unlinkSync(page.thumbPath);

    var refPages = [];
    for (var i in this.doc.pages) {
        if (this.doc.pages[i].backgroundPageId == page.id) {
            refPages.push(this.doc.pages[i]);
        }
    }

    if (refPages.length > 0) {
        var thiz = this;
        function updateBackgroundPage(pages, backgroundPage) {
            pages.forEach(function (page) {
                if (backgroundPage) {
                    page.backgroundPage = backgroundPage;
                    page.backgroundPageId = backgroundPage.id;
                } else {
                    page.backgroundPage = null;
                    page.backgroundPageId = null;
                }
                thiz.invalidateBitmapFilePath(page);
            });

            var p = thiz.activePage;
            while (p) {
                if (pages.indexOf(p) >= 0) {
                    thiz.ensurePageCanvasBackground(thiz.activePage);
                    break;
                }
                p = p.backgroundPage;
            }
        }

        if (page.backgroundPage) {
            var bgPage = page.backgroundPage;
            Dialog.confirm(
                "This page is the background page of some pages. And the background page of this page is " + bgPage.name
                + ". Do you want to change background of the pages is " + bgPage.name + "?", null,
                "Change background page to " + bgPage.name, function () {
                    updateBackgroundPage(refPages, bgPage);
                },
                "Set no background page", function () {
                    updateBackgroundPage(refPages);
                }
            );
        } else {
            updateBackgroundPage(refPages);
        }
    }

    this.sayDocumentChanged();

    if (this.activePage && this.activePage.id == page.id) {
        if (parentPage) {
            if (parentPage.children.length > 0) {
                return parentPage.children[0];
            } else {
                return parentPage;
            }
        } else {
            for (var i in this.doc.pages) {
                if (!this.doc.pages[i].parentPage) {
                    return this.doc.pages[i];
                }
            }
        }
    };
};
Controller.prototype.sayDocumentChanged = function () {
    this.modified = true;
    Dom.emitEvent("p:DocumentChanged", this.applicationPane.node(), {
        controller : this
    });
};
Controller.prototype.sayControllerStatusChanged = function () {
    Dom.emitEvent("p:ControllerStatusChanged", this.applicationPane.node(), {
        controller : this
    });
};
Controller.prototype.sayDocumentSaved = function () {
    this.modified = false;
};

Controller.prototype.checkLeftRight = function (page, dir) {
    var pages = [];
    var parentPage = page.parentPage;
    if (parentPage) {
        pages = parentPage.children;
    } else {
        for(var i = 0; i < this.doc.pages.length; i++) {
            if (this.doc.pages[i].parentPage == parentPage) {
                pages.push(this.doc.pages[i]);
            }
        }
    }
    var index = pages.indexOf(page);
    if (dir == "left" ) {
        if (index == 0) return false;
    } else {
        if (index == pages.length - 1) return false;
    }
    return true;
}

Controller.prototype.movePage = function (page, dir) {
    var pages = [];
    var parentPage = page.parentPage;
    if (parentPage) {
        pages = parentPage.children;
    } else {
        for(var i = 0; i < this.doc.pages.length; i++) {
            if (this.doc.pages[i].parentPage == parentPage) {
                pages.push(this.doc.pages[i]);
            }
        }
    }
    var index = pages.indexOf(page);
    var replacePage;
    if (dir == "left" ) {
        if (index == 0) {
            return false;
        } else {
            replacePage = pages[index -1];
        }
    } else {
        if (index == pages.length - 1) {
            return false;
        } else {
            replacePage = pages[index + 1];
        }
    }
    var pageIndex = this.doc.pages.indexOf(page);
    var replaceIndex = this.doc.pages.indexOf(replacePage);
    this.doc.pages[replaceIndex] = page;
    this.doc.pages[pageIndex] = replacePage;

    if (parentPage) {
        index = parentPage.children.indexOf(page);
        if (dir == "left") {
            var pageTmp = parentPage.children[index - 1];
            parentPage.children[index - 1] = parentPage.children[index];
            parentPage.children[index] = pageTmp;
        } else {
            var pageTmp = parentPage.children[index + 1];
            parentPage.children[index + 1] = parentPage.children[index];
            parentPage.children[index] = pageTmp;
        }
    }
    this.sayDocumentChanged();
    return true;
}
Controller.prototype.sizeToContent = function (passedPage, askForPadding) {
    var page = passedPage ? passedPage : this.activePage;
    var canvas = page.canvas;
    if (!canvas) return;

    var thiz = this;
    var padding  = 0;
    var handler = function () {
        var canvas = page.canvas;
        if (!canvas) return;
        var newSize = canvas.sizeToContent(padding, padding);
        if (newSize) {
            page.width = newSize.width;
            page.height = newSize.height;

            thiz.sayDocumentChanged();
            thiz.invalidateBitmapFilePath(page);
        }
    }.bind(this);

    if (askForPadding) {
        var paddingDialog = new PromptDialog();
        paddingDialog.open({
            title: "Fit content with padding",
            message: "Please enter the padding",
            defaultValue: 0,
            callback: function (paddingString) {
                if (!paddingString) return;
                padding = parseInt(paddingString, 10);
                if (!padding) padding = 0;
                handler();
            }
        });
        return;
    }

    handler();
} ;

Controller.prototype.sizeToBestFit = function (passedPage) {
    var page = passedPage ? passedPage : this.activePage;
    var canvas = page.canvas;
    if (!canvas) return;
    if (canvas.zoom != 1) {
        canvas.zoomTo(1);
    }
    var newSize = this.applicationPane.getBestFitSizeObject();
    if (newSize) {
        canvas.setSize(newSize.width, newSize.height);
        page.width = newSize.width;
        page.height = newSize.height;
        Config.set("lastSize", [newSize.width, newSize.height].join("x"));
        this.invalidateBitmapFilePath(page);
        this.sayDocumentChanged();
    }
};
Controller.prototype.setActiveCanvasSize = function (width, height) {
    var canvas = this.activePage.canvas;
    if (!canvas) return;
    var newSize = this.applicationPane.getBestFitSizeObject();
    canvas.setSize(width, height);
    this.activePage.width = width;
    this.activePage.height = height;
    Config.set("lastSize", [width, height].join("x"));
    this.invalidateBitmapFilePath(this.activePage);
    this.sayDocumentChanged();
};
Controller.prototype.getBestFitSize = function () {
    return this.applicationPane.getBestFitSize();
};

Controller.prototype.handleCanvasModified = function (canvas) {
    if (!canvas || !canvas.page) return;
    this.modified = true;
    canvas.page.lastModified = new Date();
    this.invalidateBitmapFilePath(canvas.page);
};
Controller.prototype.updatePageThumbnail = function (page, done) {
    var thumbPath = path.join(this.makeSubDir(Controller.SUB_THUMBNAILS), page.id + ".png");
    var scale = Controller.THUMBNAIL_SIZE / page.width;
    if (page.height > page.width) scale = Controller.THUMBNAIL_SIZE / page.height;

    var thiz = this;
    this.applicationPane.rasterizer.postBitmapGeneratingTask(page, scale, thumbPath, function (p) {
        page.thumbPath = p;
        page.thumbCreated = new Date();
        Dom.emitEvent("p:PageInfoChanged", thiz.applicationPane, {page: page});
        if (done) done();
    });
};

Controller.prototype.rasterizeCurrentPage = function (targetPage) {
    var page = targetPage ? targetPage : (this.activePage ? this.activePage : null);
    if (!page) {
        return;
    }

    var options = {};
    if (this.activePage && this.activePage.backgroundColor) {
        options.backgroundColor = this.activePage.backgroundColor.toRGBString();
    } else {
        var color = Config.get(Config.EXPORT_DEFAULT_BACKGROUND_COLOR, "");
        if (color) {
            options.backgroundColor = color;
        }
    }

    dialog.showSaveDialog({
        title: "Export page as PNG",
        defaultPath: path.join(this.documentPath && path.dirname(this.documentPath) || os.homedir(), (page.name + ".png")),
        filters: [
            { name: "PNG Image (*.png)", extensions: ["png"] }
        ]
    }).then(function (res) {
        if (!res || !res.filePath) return;
        var filePath = res.filePath;
        this.applicationPane.rasterizer.rasterizePageToFile(page, filePath, function (p, error) {
            if (!error) {
                NotificationPopup.show("Page exported as '" + path.basename(filePath) + "'.", "View", function () {
                    shell.openPath(filePath);
                });
            }
        }, undefined, false, options);
    }.bind(this));
};

Controller.prototype.copyPageBitmap = function (targetPage) {
    var page = targetPage ? targetPage : (this.activePage ? this.activePage : null);
    if (!page) {
        return;
    }

    var options = {};
    if (this.activePage && this.activePage.backgroundColor) {
        options.backgroundColor = this.activePage.backgroundColor.toRGBString();
    } else {
        var color = Config.get(Config.EXPORT_DEFAULT_BACKGROUND_COLOR, "");
        if (color) {
            options.backgroundColor = color;
        }
    }

    var crop = Config.get(Config.EXPORT_CROP_FOR_CLIPBOARD, false);

    if (crop) {
        page.canvas.selectAll();
        page.canvas.doGroup();
        page.canvas.sizeToContent(20, 20);

        page.width = page.canvas.width;
        page.height = page.canvas.height;
    }

    var thiz = this;

    window.setTimeout(function () {
        var tmp = require("tmp");
        var filePath = tmp.tmpNameSync();
        thiz.applicationPane.rasterizer.rasterizePageToFile(page, filePath, function (p, error) {
            if (!error) {
                var image = nativeImage.createFromPath(filePath);
                var result = clipboard.writeImage(image);
                fs.unlinkSync(filePath);
                NotificationPopup.show("Page bitmap copied into clipboard.");
            }
        }, undefined, false, options);
    }, 100);
};

Controller.prototype.rasterizeSelection = function (options) {
    var target = Pencil.activeCanvas.currentController;
    if (!target || !target.getGeometry) return;

    if (!options) options = {};
    if (this.activePage && this.activePage.backgroundColor) {
        options.backgroundColor = this.activePage.backgroundColor.toRGBString();
    } else {
        var color = Config.get(Config.EXPORT_DEFAULT_BACKGROUND_COLOR, "");
        if (color) {
            options.backgroundColor = color;
        }
    }

    if (options && options.target == "clipboard") {
        var tmp = require("tmp");
        var filePath = tmp.tmpNameSync();

        this.applicationPane.rasterizer.rasterizeSelectionToFile(target, filePath, function (p, error) {
            if (!error) {
                var image = nativeImage.createFromPath(filePath);
                clipboard.writeImage(image);
                fs.unlinkSync(filePath);
                NotificationPopup.show("Page bitmap copied into clipboard.");
            }
        }, undefined, options);
    } else {
        dialog.showSaveDialog({
            title: "Export selection as PNG",
            defaultPath: path.join(this.documentPath && path.dirname(this.documentPath) || os.homedir(), ""),
            filters: [
                { name: "PNG Image (*.png)", extensions: ["png"] }
            ]
        }).then(function (res) {
            if (!res || !res.filePath) return;
            var filePath = res.filePath;
            this.applicationPane.rasterizer.rasterizeSelectionToFile(target, filePath, function (p, error) {
                if (!error) {
                    NotificationPopup.show("Selection exported as '" + path.basename(filePath) + "'.", "View", function () {
                        shell.openPath(filePath);
                    });
                }
            }, undefined, options);
        }.bind(this));
    }

};

Controller.prototype.copyAsRef = function (sourcePath, callback) {
    if (!path.isAbsolute(sourcePath)) {
        sourcePath = path.normalize(path.join(path.dirname(this.documentPath), sourcePath));
        console.log("Resolving relative path to: ", sourcePath);
    }

    var cacheKey = sourcePath + "@" + fs.statSync(sourcePath).mtimeMs;

    if (this.pathToRefCache && this.pathToRefCache[cacheKey]) {
        callback(this.pathToRefCache[cacheKey]);
        return;
    }

    var id = Util.newUUID() + path.extname(sourcePath) || ".data";
    var filePath = path.join(this.makeSubDir(Controller.SUB_REFERENCE), id);

    if (!this.pathToRefCache) this.pathToRefCache = {};
    this.pathToRefCache[cacheKey] = id;

    var rd = fs.createReadStream(sourcePath);
    rd.on("error", function (error) {
        callback(null, error);
    });
    var wr = fs.createWriteStream(filePath);
    wr.on("error", function (error) {
        callback(null, error);
    });

    wr.on("close", function (ex) {
        callback(id);
    });

    rd.pipe(wr);
};
Controller.prototype.generateCollectionResourceRefId = function (collection, resourcePath) {
    var id = "collection " + collection.id + "@" + collection.parsedAt + " " + resourcePath;
    var md5 = require("md5");
    id = md5(id) + path.extname(resourcePath);

    id = id.replace(/[^a-z\-0-9]+/gi, "_");

    return id;
};
Controller.prototype.collectionResourceAsRefSync = function (collection, resourcePath) {
    var parts = resourcePath.split("/");
    sourcePath = collection.installDirPath;
    for (var p of parts) {
        if (p.indexOf("..") >= 0 || p.indexOf("\\") >= 0) return null;
        sourcePath = path.join(sourcePath, p);
    }
    if (!fs.existsSync(sourcePath)) {
        console.error("Path not found: " + sourcePath);
        return null;
    }

    var id = this.generateCollectionResourceRefId(collection, resourcePath);

    var filePath = path.join(this.makeSubDir(Controller.SUB_REFERENCE), id);

    if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, fs.readFileSync(sourcePath));
    }

    return id;
};
Controller.prototype.nativeImageToRefSync = function (nativeImage) {
    var id = Util.newUUID() + ".png";
    var filePath = path.join(this.makeSubDir(Controller.SUB_REFERENCE), id);
    fs.writeFileSync(filePath, nativeImage.toPNG());

    return id;
};
Controller.prototype.svgImageToRefSync = function (svg) {
    var id = Util.newUUID() + "_svg";
    var filePath = path.join(this.makeSubDir(Controller.SUB_REFERENCE), id);
    fs.writeFileSync(filePath, svg, "utf8");

    return id;
};
Controller.prototype.refIdToFilePath = function (id) {
    var fullPath = path.join(Pencil.documentHandler.tempDir.name, Controller.SUB_REFERENCE);
    fullPath = path.join(fullPath, id);

    return fullPath;
};

Controller.prototype.refIdToUrl = function (id) {
    var filePath = this.refIdToFilePath(id);
    var stat = fs.statSync(filePath);
    return ImageData.filePathToURL(filePath) + "?token=" + stat.mtime.getTime();
};

Controller.prototype._findPageIndex = function (pages, id) {
    for (var i = 0; i < pages.length; i ++) {
        if (pages[i].id == id) return i;
    }
    return -1;
};
Controller.prototype.movePageTo = function (pageId, targetPageId, left) {
    if (pageId == targetPageId) return;
    var page = this.findPageById(pageId);
    if (!page) return;

    var targetPage = this.findPageById(targetPageId);
    if (!targetPage) return;

    var list = page.parentPage ? page.parentPage.children : this.doc.pages;
    var index = list.indexOf(page);
    var targetIndex = list.indexOf(targetPage);

    if (index < 0 || targetIndex < 0) return;

    list.splice(index, 1);
    targetIndex = list.indexOf(targetPage);

    if (!left) targetIndex ++;
    list.splice(targetIndex, 0, page);

    //sort the whole tree
    function assignIndexes(pages, level, parentPage) {
        pages.forEach(function (page, index) {
            if (!parentPage && page.parentPage) return;
            page._tempIndex = (parentPage ? parentPage._tempIndex : 0) +  (index + 1) / level;

            if (page.children) assignIndexes(page.children, level * 100, page);
        });
    }

    assignIndexes(this.doc.pages, 1, null);

    this.doc.pages.sort(function (p1, p2) {
        return p1._tempIndex - p2._tempIndex;
    });

    this.doc.pages.forEach(function (page) {
        delete page._tempIndex;
    });

    this.sayDocumentChanged();
};
/*
 * orderedPages must hold every page under one parent (or every top-level page) exactly once.
 * The document file stores only the flat doc.pages order and FileHandler rebuilds each
 * children array from it on load, so doc.pages is rebuilt here by a depth-first walk of
 * the page tree. That keeps child pages right after their parent and makes the new
 * sibling order survive save and reopen.
 */
Controller.prototype.reorderSiblingPages = function (orderedPages) {
    var parentPage = orderedPages[0].parentPage || null;
    var topLevelPages = parentPage ? this.doc.pages.filter(function (page) { return !page.parentPage; }) : orderedPages;

    var treeOrder = [];
    function append(page) {
        treeOrder.push(page);
        (page === parentPage ? orderedPages : page.children).forEach(append);
    }
    topLevelPages.forEach(append);

    if (treeOrder.length != this.doc.pages.length) {
        throw new Error("Page reorder would change the page count from " + this.doc.pages.length + " to " + treeOrder.length + "; orderedPages must list every sibling exactly once.");
    }

    if (parentPage) parentPage.children.splice(0, parentPage.children.length, ...orderedPages);
    this.doc.pages.splice(0, this.doc.pages.length, ...treeOrder);

    this.sayDocumentChanged();
};
Controller.prototype.scheduleUpdatePageThumbnail = function (page) {
    var pending = this.pendingThumbnailerMap[page.id];
    if (pending) {
        window.clearTimeout(pending);
    }

    this.pendingThumbnailerMap[page.id] = window.setTimeout(function () {
        this.pendingThumbnailerMap[page.id] = null;
        this.updatePageThumbnail(page);
    }.bind(this), 2000);

};
Controller.prototype.cancelPendingThumbnails = function () {
    Object.values(this.pendingThumbnailerMap).forEach((pending) => window.clearTimeout(pending));
    this.pendingThumbnailerMap = {};
    this.applicationPane.rasterizer.cancelBitmapGeneratingTasks();
};

Controller.prototype.invalidateBitmapFilePath = function (page, invalidatedIds) {
    if (!invalidatedIds) invalidatedIds = [];
    if (invalidatedIds.indexOf(page.id) >= 0) return;

    if (page.bitmapCache) {
        for (var key in page.bitmapCache) {
            var filePath = page.bitmapCache[key];
            try {
                fs.unlinkSync(filePath);
            } catch (e) {
            }
        }
        page.bitmapCache = null;
    }

    this.scheduleUpdatePageThumbnail(page);

    invalidatedIds.push(page.id);
    for (let p of this.doc.pages) {
        if (p.backgroundPageId == page.id) this.invalidateBitmapFilePath(p, invalidatedIds);
    }
};
/*
 * The note is kept apart from updatePageProperties, which resets every property it is not given.
 * Saving rewrites only pages loaded in a canvas, so an unloaded page needs its properties
 * written to its temp file here.
 */
Controller.prototype.updatePageNote = function (page, noteHtml) {
    page.note = RichText.fromString(noteHtml);
    if (!page.canvas) this.serializePageProperties(page);
    this.sayDocumentChanged();
};
Controller.prototype.updatePageProperties = function (page, options) {
    if (!options) options = {};

    var name = options.name || "Untitled Page";
    var width = options.width || 100;
    var height = options.height || 100;
    var backgroundPageId = options.backgroundPageId || null;
    var backgroundColor = options.backgroundColor || null;
    var parentPageId = options.parentPageId || null;
    var copyBackgroundLinks = options.copyBackgroundLinks || false;

    page.name = name;
    page.backgroundColor = backgroundColor;
    page.backgroundPageId = backgroundPageId;
    page.backgroundPage = backgroundPageId ? this.findPageById(backgroundPageId) : null;
    page.copyBackgroundLinks = copyBackgroundLinks || false;

    if (parentPageId) {
        if (page.parentPageId != parentPageId) {
            if (page.parentPageId) {
                var p = this.findPageById(page.parentPageId);
                var index = p.children.indexOf(page);
                if (index >= 0) p.children.splice(index, 1);
            }
            var parentPage = this.findPageById(parentPageId);
            parentPage.children.push(page);
            page.parentPage = parentPage;
            page.parentPageId = parentPageId;
        }
    } else {
        if (page.parentPageId) {
            var p = this.findPageById(page.parentPageId);
            var index = p.children.indexOf(page);
            if (index >= 0) p.children.splice(index, 1);

            var docIndex = this.doc.pages.indexOf(page);
            if (docIndex >= 0) {
                this.doc.pages.splice(docIndex, 1);
                this.doc.pages.push(page);
            }

            page.parentPage = null;
            page.parentPageId = null;
        }
    }

    page.width = width;
    page.height = height;
    if (page.id == this.activePage.id) {
        page.canvas.setSize(page.width, page.height);
    }

    // Saving rewrites only pages that are loaded in a canvas; an unloaded page keeps its properties in its own file.
    if (!page.canvas) this.serializePageProperties(page);

    this.invalidateBitmapFilePath(page);
    var p = this.activePage;
    while (p) {
        if (p.id == page.id) {
            this.ensurePageCanvasBackground(this.activePage);
            break;
        }
        p = p.backgroundPage;
    }

    Pencil.controller.sayDocumentChanged();
};
Controller.prototype.getRootPages = function () {
    if (!this.doc) throw "No document available";
    var rootPages = [];
    this.doc.pages.forEach(function (page) {
        if (!page.parentPage) rootPages.push(page);
    });

    return rootPages;
};
Controller.prototype.exportCurrentDocument = function () {
    Pencil.documentExportManager.exportDocument(this.doc);
};
Controller.prototype.printCurrentDocument = function () {
    Pencil.documentExportManager.exportDocument(this.doc, "PrintingExporter");
};
Controller.prototype.prepareForEmbedding = function (node, onPreparingDoneCallback) {
    var invalidateTasks = [];
    var invalidationIndex = -1;


    function createInvalidationTask(type, name, propertyNode) {
        return function (__callback) {
            var value = type.fromString(propertyNode.textContent);
            type.prepareForEmbedding(value, function (invalidatedValue, error) {
                if (invalidatedValue) {
                    Shape.storePropertyToNode(name, invalidatedValue, propertyNode);
                }
                __callback();
            });
        };
    }

    function runNextValidation(callback) {
        invalidationIndex ++;
        if (invalidationIndex >= invalidateTasks.length) {
            callback();
            return;
        }
        var task = invalidateTasks[invalidationIndex];
        task(function () {
            runNextValidation(callback);
        });
    }

    Dom.workOn("//svg:g[@p:type='Shape']", node, function (shapeNode) {
        var defId = shapeNode.getAttributeNS(PencilNamespaces.p, "def");
        var def = CollectionManager.shapeDefinition.locateDefinition(defId);
        if (!def) return;

        Dom.workOn("./p:metadata/p:property", shapeNode, function (propertyNode) {
            var name = propertyNode.getAttribute("name");
            var propertyDef = def.propertyMap[name];
            if (!propertyDef || !propertyDef.type.prepareForEmbedding) return;
            var type = propertyDef.type;

            invalidateTasks.push(createInvalidationTask(type, name, propertyNode));

        });
    });


    runNextValidation(function () {
        if (onPreparingDoneCallback) onPreparingDoneCallback();
    });
};

Controller.prototype.exportAsLayout = function () {
    var container = Pencil.activeCanvas.drawingLayer;

    var pw = parseFloat(this.activePage.width);
    var ph = parseFloat(this.activePage.height);

    var items = [];

    var outputPath = null;
    var outputDir = null;
    const IMAGE_FILE = "layout_image.png";

    var devCollection = CollectionManager.getDeveloperStencil();

    Dom.workOn("//svg:g[@p:type='Shape']", container, function (g) {
            var dx = 0; //rect.left;
            var dy = 0; //rect.top;

            var owner = g.ownerSVGElement;

            if (owner.parentNode && owner.parentNode.getBoundingClientRect) {
                var rect = owner.parentNode.getBoundingClientRect();
                dx = rect.left;
                dy = rect.top;
            }

            debug("dx, dy: " + [dx, dy]);

            rect = g.getBoundingClientRect();

            var linkingInfo = {
                node: g,
                sc: g.getAttributeNS(PencilNamespaces.p, "sc"),
                refId: g.getAttributeNS(PencilNamespaces.p, "def"),
                geo: {
                    x: rect.left - dx,
                    y: rect.top - dy,
                    w: rect.width - 2,
                    h: rect.height - 2
                }
            };

            if (devCollection) {
                if (linkingInfo.sc) {
                    if (!devCollection.getShortcutByDisplayName(devCollection.id + ":" + linkingInfo.sc)) return;
                } else if (linkingInfo.refId) {
                    if (!devCollection.getShapeDefById(linkingInfo.refId)) return;
                }
            }
//            if (!linkingInfo.refId) return;

            items.push(linkingInfo);
    });

    var current = 0;
    var thiz = this;
    var done = function () {
        var html = document.createElementNS(PencilNamespaces.html, "html");

        var body = document.createElementNS(PencilNamespaces.html, "body");
        html.appendChild(body);

        var div = document.createElementNS(PencilNamespaces.html, "div");
        div.setAttribute("style", "position: relative; padding: 0px; margin: 0px; width: " + pw + "px; height: " + ph + "px;");
        body.appendChild(div);

        /*
        var canvas = document.createElementNS(PencilNamespaces.html, "canvas");
        canvas.setAttribute("width", pw);
        canvas.setAttribute("height", ph);

        */

        var bg = document.createElementNS(PencilNamespaces.html, "img");
        bg.setAttribute("style", "width: " + pw + "px; height: " + ph + "px;");
        bg.setAttribute("src", IMAGE_FILE + "?ts=" + (new Date().getTime()));
        div.appendChild(bg);

        for (var i = 0; i < items.length; i ++) {
            var link = items[i];
            var img = document.createElementNS(PencilNamespaces.html, "img");
            img.setAttribute("src", "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVQYV2NgYAAAAAMAAWgmWQ0AAAAASUVORK5CYII=");
            if (link.sc) {
                img.setAttribute("sc-ref", link.sc);
            } else {
                img.setAttribute("ref", link.refId);
            }
            img.setAttribute("id", link.refId);
            var css = new CSS();
            css.set("position", "absolute");
            css.set("left", "" + link.geo.x + "px");
            css.set("top", "" + link.geo.y + "px");
            css.set("width", "" + link.geo.w + "px");
            css.set("height", "" + link.geo.h + "px");
            /*
            css.set("left", "" + (100 * link.geo.x / pw) + "%");
            css.set("top", "" + (100 * link.geo.y / ph) + "%");
            css.set("width", "" + (100 * link.geo.w / pw) + "%");
            css.set("height", "" + (100 * link.geo.h / ph) + "%");
            */
            img.setAttribute("style", css.toString());

            div.appendChild(img);
        }

        Dom.serializeNodeToFile(html, outputPath, "");
        CollectionManager.reloadDeveloperStencil();
    };


    var defaultPath = "Layout.xhtml";
    if (devCollection) {
        defaultPath = path.join(devCollection.installDirPath, defaultPath);
    }

    dialog.showSaveDialog(remote.getCurrentWindow(), {
        title: "Export Layout",
        defaultPath: defaultPath,
        filters: [{name: 'XHTML Layout', extensions: ["xhtml"]}]
    }).then(function (res) {
        if (!res || !res.filePath) return;
        var filePath = res.filePath;
        outputPath = filePath;
        outputImage = path.join(path.dirname(outputPath), IMAGE_FILE);
        Pencil.rasterizer.rasterizePageToFile(thiz.activePage, outputImage, function (p, error) {
            done();
        });
    });
};

Controller.prototype.getDocumentPageMargin = function () {
    if (!StencilCollectionBuilder.isDocumentConfiguredAsStencilCollection()) {
        return null;
    }
    var options = StencilCollectionBuilder.getCurrentDocumentOptions();
    if (!options) {
        return null;
    }

    return options.pageMargin || Config.get(Config.DEV_PAGE_MARGIN_SIZE) || 40;
};

Controller.prototype.logShapeReparationRequest = function (shapeNode) {
    if (!this.repairingShapes) this.repairingShapes = [];
    this.repairingShapes.push(shape);
};

Config.CAPTURE_INSERT_BITMAP_AS_DEFID = Config.define("capture.insert_bitmap_shape_id", "Evolus.Common:Bitmap");

Controller.prototype.handleNewDocumentFromImage = function (filePath) {
    ImageData.fromExternalToImageData(filePath, function (imageData) {
        if (!imageData) return;

        var ratio = window.devicePixelRatio || 1;
        var dim = new Dimension(Math.round(imageData.w / ratio), Math.round(imageData.h / ratio));

        var options = {
            name: path.basename(filePath),
            width: dim.w,
            height: dim.h,
            backgroundPageId: null,
            backgroundColor: Color.fromString("#FFFFFFFF"),
            note: "",
            parentPageId: null,
            activateAfterCreate: true
        };

        this.newPage(options);

        var page = this.activePage;

        var def = CollectionManager.shapeDefinition.locateDefinition(Config.get(Config.CAPTURE_INSERT_BITMAP_AS_DEFID));
        if (!def) return;

        page.canvas.insertShape(def, null);
        if (!page.canvas.currentController) return;

        var controller = page.canvas.currentController;

        page.canvas.currentController.setProperty("imageData", imageData);
        page.canvas.currentController.setProperty("box", dim);
        page.canvas.invalidateEditors();
    }.bind(this));
};

Controller.prototype.handleGlobalScreencapture = function (mode) {
    var newDocumentCreated = false;
    if (!this.doc) {
        Pencil.documentHandler.newDocument();
        newDocumentCreated = true;
    }


    ImageData.fromScreenshot(function (imageData, options, error) {
        if (imageData) {
            electron.remote.getCurrentWindow().show();
            electron.remote.getCurrentWindow().focus();

            if (!newDocumentCreated) {
                var options = {
                    name: "Capture " + new Date(),
                    width: imageData.w,
                    height: imageData.h,
                    backgroundPageId: null,
                    backgroundColor: Color.fromString("#FFFFFFFF"),
                    note: "",
                    parentPageId: null,
                    activateAfterCreate: true
                };

                this.newPage(options);
            } else {
                this.setActiveCanvasSize(imageData.w, imageData.h)
            }

            var page = this.activePage;

            var def = CollectionManager.shapeDefinition.locateDefinition(Config.get(Config.CAPTURE_INSERT_BITMAP_AS_DEFID));
            if (!def) return;

            page.canvas.insertShape(def, null);
            if (!page.canvas.currentController) return;

            var controller = page.canvas.currentController;

            var dim = new Dimension(imageData.w, imageData.h);
            page.canvas.currentController.setProperty("imageData", imageData);
            page.canvas.currentController.setProperty("box", dim);
            page.canvas.invalidateEditors();
        }
    }.bind(this), mode ? {
        mode: mode,
        includePointer: false,
        hidePencil: false,
        delay: 0
    } : undefined);
};

Controller.prototype.getDocumentColorPalette = function () {
    if (!this.doc) return null;
    var colors = this.doc.properties.colorPalette;
    if (!colors) return [];
    return colors.split(",").map(function (c) {
        return Color.fromString(c);
    });
};
Controller.prototype.addColorIntoDocumentPalette = function (color) {
    if (!this.doc) return;
    var colors = this.getDocumentColorPalette();
    if (typeof(color) == "string") color = Color.fromString(color);

    var found = false;
    colors.forEach(function (c) {
        if (c.toString() == color.toString()) {
            found = true;
        }
    });

    if (found) return;

    colors.push(color);

    this.doc.properties.colorPalette = colors.map(function (c) {
        return c.toString();
    }).join(",");
};

Controller.prototype.removeColorFromDocumentPalette = function (color) {
    if (!this.doc) return;
    var colors = this.getDocumentColorPalette();
    if (typeof(color) == "string") color = Color.fromString(color);

    colors = colors.filter(function (c) {
        return c.toString() != color.toString();
    });

    this.doc.properties.colorPalette = colors.map(function (c) {
        return c.toString();
    }).join(",");
};


window.addEventListener("beforeunload", function (event) {
    // Due to a change of Chrome 51, returning non-empty strings or true in beforeunload handler now prevents the page to unload
    if (Pencil.documentHandler && Pencil.documentHandler.isSaving) {
        console.log("Close during save prevented!");
        event.returnValue = false;
        return;
    }

    Config.set("view.startMaximized", remote.getCurrentWindow().isMaximized());

    if (remote.app.devEnable) return;

    if (Controller.ignoreNextClose) {
        Controller.ignoreNextClose = false;
        event.returnValue = false;
        return;
    }

    if (Controller._instance.doc) {
        setTimeout(function () {
            Controller._instance.confirmAndclose(function () {
                Controller.ignoreNextClose = false;
                var currentWindow = remote.getCurrentWindow();
                currentWindow.close();
            });
        }, 10);
        event.returnValue = false;
        return;
    }
});
Config.SHORTCUT_GLOBALSCREENCAPTURE_AREA = Config.define("shortcut.global.screencapture_area", "Super+F12");
GlobalShortcutHelper.register("global-screencapture-area", Config.get(Config.SHORTCUT_GLOBALSCREENCAPTURE_AREA), function () {
    console.log("global-screencapture-area triggered");
    if (!Controller._instance) return;

    Controller._instance.handleGlobalScreencapture(BaseCaptureService.MODE_AREA);
});
