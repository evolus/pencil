function FileToolbar() {
    ToolBar.call(this);
}
__extend(ToolBar, FileToolbar);

FileToolbar.prototype.registerCommands = function () {
    UICommandManager.register({
        key: "newDocumentCommand",
        label: "New Document",
        icon: "note_add",
        isValid: function () { return true; },
        run: function () {
            Pencil.documentHandler.newDocument();
            // Pencil.controller.newDocument();
        },
        shortcut: "Ctrl+N"
    });
    UICommandManager.register({
        key: "openDocumentCommand",
        label: "Open...",
        icon: "open_in_browser",
        isValid: function () { return true; },
        run: function () {
            Pencil.documentHandler.openDocument();
            // Pencil.controller.openDocument();
        },
        shortcut: "Ctrl+O"
    });
    UICommandManager.register({
        key: "saveDocumentCommand",
        label: "Save",
        icon: "save",
        isValid: function () { return Pencil.controller.doc; },
        run: function () {
            Pencil.documentHandler.saveDocument();
        },
        shortcut: "Ctrl+S"
    });
    UICommandManager.register({
        key: "closeDocumentCommand",
        label: "Close",
        icon: "close",
        isValid: function () { return Pencil.controller.doc; },
        run: function () {
            Pencil.controller.confirmAndclose(function () {
                ApplicationPane._instance.showStartupPane();
            });
        },
        shortcut: "Ctrl+Shift+W"
    });
    UICommandManager.register({
        key: "saveAsDocumentCommand",
        label: "Save As...",
        isValid: function () { return Pencil.controller.doc && Pencil.controller.documentPath; },
        run: function () {
            Pencil.documentHandler.saveAsDocument();
            // Pencil.controller.saveAsDocument();
        },
        shortcut: "Ctrl+Shift+S"
    });

    UICommandManager.register({
        key: "previewPrototypeCommand",
        watchEvents: "p:ControllerStatusChanged p:DocumentChanged p:CanvasActived",
        label: "Preview Prototype",
        icon: "play_arrow",
        keepsPrototypePreview: true,
        isValid: function () { return Pencil.controller.doc && Pencil.controller.doc.pages.length > 0; },
        run: function (event) {
            // Holding the shortcut must not toggle preview on every key repeat.
            if (event && event.repeat) return;

            var pane = ApplicationPane._instance;
            if (pane.isPrototypePreviewOpen()) {
                pane.closePrototypePreview();
            } else {
                pane.openPrototypePreview();
            }
        },
        shortcut: "Ctrl+Alt+RETURN",
        shortcutLabel: "Ctrl+Alt+Enter"
    });
    UICommandManager.register({
        key: "exportDocumentCommand",
        label: "Export...",
        icon: "file_download",
        isValid: function () { return Pencil.controller.doc; },
        run: function () {
            Pencil.controller.exportCurrentDocument();
        },
        shortcut: "Ctrl+Shift+E"
    });
    UICommandManager.register({
        key: "printDocumentCommand",
        label: "Print...",
        icon: "print",
        isValid: function () { return Pencil.controller.doc; },
        run: function () {
            Pencil.controller.printCurrentDocument();
        },
        shortcut: "Ctrl+P"
    });


    UICommandManager.register({
        key: "exportPageAsPNGButton",
        label: "Export page as PNG...",
        isValid: function () { return true; },
        run: function () {
            if (Pencil.controller.activePage) {
                Pencil.controller.rasterizeCurrentPage(Pencil.controller.activePage);
            }
        },
        shortcut: "Ctrl+E"
    });

    UICommandManager.register({
        key: "copyPageBitmapCommand",
        label: "Copy Page Bitmap",
        isValid: function () { return true; },
        run: function () {
            Pencil.controller.copyPageBitmap(Pencil.controller.activePage);
        },
        shortcut: "Ctrl+Shift+C"
    });

    UICommandManager.register({
        key: "exportSelectionAsPNGButton",
        label: "Export selection as PNG...",
        run: function (event) {
            Pencil.controller.rasterizeSelection({
                target: event.shiftKey ? "clipboard" : "file"
            });
        },
        shortcut: "Ctrl+Alt+E"
    });


};
