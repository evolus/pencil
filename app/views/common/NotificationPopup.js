function NotificationPopup() {
    Popup.call(this);

    this.skipStack = true;

    this.bind("click", function () {
        if (this.actionHandler) this.actionHandler();
        window.setTimeout(function () {
            if (!this.hidden) this.close();
        }.bind(this), 200);
    }, this.actionButton);

    this.bind("click", function () {
        if (this.secondaryActionHandler) this.secondaryActionHandler();
        window.setTimeout(function () {
            if (!this.hidden) this.close();
        }.bind(this), 200);
    }, this.secondaryButton);
}
__extend(Popup, NotificationPopup);

NotificationPopup.prototype.setup = function (message, actionTitle, actionHandler, secondaryActionTitle, secondaryActionHandler) {
    this.messagePane.innerHTML = Dom.htmlEncode(message).replace(/\n/g, "<br/>");
    Dom.toggleClass(this.node(), "WithAction", actionTitle || secondaryActionTitle);

    if (actionTitle) {
        Dom.show(this.actionButton);
        this.actionButton.innerHTML = Dom.htmlEncode(actionTitle);
        this.actionHandler = actionHandler;
    } else {
        Dom.hide(this.actionButton);
    }

    if (secondaryActionTitle) {
        Dom.show(this.secondaryButton);
        this.secondaryButton.innerHTML = Dom.htmlEncode(secondaryActionTitle);
        this.secondaryActionHandler = secondaryActionHandler;
    } else if (this.secondaryButton) {
        Dom.hide(this.secondaryButton);
    }

    if (actionTitle || secondaryActionTitle) {
        Dom.show(this.footer);
    } else {
        this.footer.style.display = "none";
    }
};

NotificationPopup.prototype._setPosition = function (x, y) {
    this.popupContainer.style.left = x + "px";
    this.popupContainer.style.top = y + "px";
    this.popupContainer.style.transition = "";

    window.setTimeout(function () {
        this.popupContainer.style.left = x + "px";
        this.popupContainer.style.top = (y - 100) + "px";
        this.popupContainer.style.opacity = "0";
        window.setTimeout(function () {
            this.popupContainer.style.top = y + "px";
            this.popupContainer.style.opacity = "0.85";
            this.popupContainer.style.transition = "opacity 0.2s ease, top 0.2s ease";
            this.popupContainer._y = y;
        }.bind(this), 10);
    }.bind(this), 0);

};

NotificationPopup.prototype.hide = function (silent) {
    this.popupContainer.style.top = (this.popupContainer._y - 100) + "px";
    this.popupContainer.style.opacity = 0;
    window.setTimeout(function () {
        this.popupContainer.style.visibility = "hidden";
        if (!silent) Dom.emitEvent("p:PopupHidden", this.node());
        if (this.onHide) this.onHide();
        if (this.e(this.shouldDetach)) this.detach();
    }.bind(this), 300);

    this.visible = false;
}

NotificationPopup.queueHandler = new QueueHandler();

NotificationPopup.show = function (message, actionTitle, actionHandler, secondaryActionTitle, secondaryActionHandler, duration) {
    var task = function (__callback) {
        var popup = new NotificationPopup();
        popup.onHide = function () {
            popup.hidden = true;
            __callback();
        };
        popup.setup(message, actionTitle, actionHandler, secondaryActionTitle, secondaryActionHandler);
        popup.show(ApplicationPane._instance.node(), "right-inside", "top-inside", 20, 20);
        var timeout = duration !== undefined ? duration : (actionTitle ? 4000 : 2500);
        if (timeout > 0) {
            window.setTimeout(function () {
                 if (!popup.hidden) popup.close();
            }, timeout);
        }
    };

    NotificationPopup.queueHandler.submit(task);
};

/* Returns a handle whose close() also drops the hint when it is still waiting in the queue. */
NotificationPopup.showHint = function (anchor, message, detail, duration) {
    var popup = null;
    var closed = false;
    var close = function () {
        if (closed) return;
        closed = true;
        if (popup) popup.close();
    };

    NotificationPopup.queueHandler.submit(function (__callback) {
        if (closed) {
            __callback();
            return;
        }
        popup = new NotificationPopup();
        popup.onHide = __callback;
        popup.setup(message);
        popup.messagePane.appendChild(Dom.newDOMElement({_name: "div", "class": "Detail", _text: detail}));
        popup.show(anchor, "right-inside", "top-inside", 20, 20);
        window.setTimeout(close, duration);
    });

    return {close: close};
};
