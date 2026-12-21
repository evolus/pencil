function SizeToolbar() {
    ToolBar.call(this);
}
__extend(ToolBar, SizeToolbar);

SizeToolbar.prototype.registerCommands = function () {
    UICommandManager.register({
        key: "makeSameWidthCommand",
        watchEvents: "p:TargetChanged",
        label: "Make same width",
        shortcut: "W",
        isValid: function () { return Pencil.activeCanvas && Pencil.activeCanvas.currentController && Pencil.activeCanvas.currentController.makeSameWidth; },
        run: function () {
            Pencil.activeCanvas.runOnSelection("makeSameWidth", Util.getMessage("action.make.same.size"));
        }
    });

    UICommandManager.register({
        key: "makeSameHeightCommand",
        watchEvents: "p:TargetChanged",
        label: "Make same height",
        shortcut: "H",
        isValid: function () { return Pencil.activeCanvas && Pencil.activeCanvas.currentController && Pencil.activeCanvas.currentController.makeSameHeight; },
        run: function () {
            Pencil.activeCanvas.runOnSelection("makeSameHeight", Util.getMessage("action.make.same.size"));
        }
    });
    UICommandManager.register({
        key: "makeSameMinWidthCommand",
        watchEvents: "p:TargetChanged",
        label: "Make same min width",
        shortcut: "Ctrl+W",
        isValid: function () { return Pencil.activeCanvas && Pencil.activeCanvas.currentController && Pencil.activeCanvas.currentController.makeSameMinWidth; },
        run: function () {
            Pencil.activeCanvas.runOnSelection("makeSameMinWidth", Util.getMessage("action.make.same.size"));
        }
    });
    UICommandManager.register({
        key: "makeSameMinHeightCommand",
        watchEvents: "p:TargetChanged",
        label: "Make same min height",
        shortcut: "Ctrl+H",
        isValid: function () { return Pencil.activeCanvas && Pencil.activeCanvas.currentController && Pencil.activeCanvas.currentController.makeSameMinHeight; },
        run: function () {
            Pencil.activeCanvas.runOnSelection("makeSameMinHeight", Util.getMessage("action.make.same.size"));
        }
    });
    UICommandManager.register({
        key: "makeSameHorizontalSpaceCommand",
        watchEvents: "p:TargetChanged",
        label: "Make same horizontal gap",
        shortcut: "O",
        isValid: function () { return Pencil.activeCanvas && Pencil.activeCanvas.currentController && Pencil.activeCanvas.currentController.makeSameHorizontalSpace; },
        run: function () {
            Pencil.activeCanvas.runOnSelection("makeSameHorizontalSpace", Util.getMessage("action.make.same.gap"));
        }
    });
    UICommandManager.register({
        key: "makeSameVerticalSpaceCommand",
        watchEvents: "p:TargetChanged",
        shortcut: "V",
        label: "Make same vertical gap",
        isValid: function () { return Pencil.activeCanvas && Pencil.activeCanvas.currentController && Pencil.activeCanvas.currentController.makeSameVerticalSpace; },
        run: function () {
            Pencil.activeCanvas.runOnSelection("makeSameVerticalSpace", Util.getMessage("action.make.same.gap"));
        }
    });
};
