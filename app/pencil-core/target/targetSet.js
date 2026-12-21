function TargetSet(canvas, targets) {
    this.canvas = canvas;
    this.targets = targets;
    this.targetIds = [];

    this.id = "sys_currentTargetSet";
    for (var target of this.targets) this.targetIds.push(target.id);

    var propertyGroup = new PropertyGroup();
    propertyGroup.name = Util.getMessage("shape.properties.label");

    var firstGroups = this.targets[0].getPropertyGroups();

    for (g in firstGroups) {
        for (p in firstGroups[g].properties) {
            var propDef = firstGroups[g].properties[p];

            var ok = true;
            for (var i = 1; i < this.targets.length; i++) {
                var target = this.targets[i];
                var propGroups = target.getPropertyGroups();

                var found = false;
                for (g1 in propGroups) {
                    for (p1 in propGroups[g1].properties) {
                        var def = propGroups[g1].properties[p1];

                        if (propDef.isSimilarTo(def)) {
                            found = true;
                            break;
                        }
                    }
                    if (found) break;
                }

                if (!found) {
                    ok = false;
                    break;
                }
            }
            if (!ok) continue;

            propertyGroup.properties.push(propDef);
        }
    }
    this.propertyGroup = propertyGroup;
}
TargetSet.prototype.isFor = function (svg) {
    return false;
};
TargetSet.prototype.getProperties = function () {
    var properties = {};
    for (var p in this.propertyGroup.properties) {
        var name = this.propertyGroup.properties[p].name;
        properties[name] = this.getProperty(name);
    }

    return properties;
};
TargetSet.prototype.setInitialPropertyValues = function () {
};
TargetSet.prototype.applyBehaviorForProperty = function (name) {
};
TargetSet.prototype.getPropertyGroups = function () {
    return [this.propertyGroup];
};
TargetSet.prototype.setProperty = function (name, value, nested, mask) {
    this.canvas.run(function () {
        for (var target of this.targets) {
            target.setProperty(name, value, nested, mask);
        }
    }, this, Util.getMessage("action.set.shape.properties"));
};
TargetSet.prototype.setMetadata = function (name, value) {
    for (var t in this.targets) {
        this.targets[t].setMetadata(name, value);
    }
};
TargetSet.prototype.getMetadata = function (name) {
    return null;
};
TargetSet.prototype.getProperty = function (name, any) {
    if (name == "box") return null;
    var firstValue = this.targets[0].getProperty(name);

    //TODO: add additonal info to indicate sameness
    return firstValue;

    // if (!firstValue) return null;

    // if (any) return firstValue;
    //
    // var same = true;
    // for (var i = 1; i < this.targets.length; i ++) {
    //     var target = this.targets[i];
    //     var value = target.getProperty(name);
    //
    //     if (value == null) return null;
    //     if (firstValue.toString() != value.toString()) {
    //         same = false;
    //         break;
    //     }
    // }
    //
    // return same ? firstValue : null;
};
TargetSet.prototype.locatePropertyNode = function (name) {
    return null;
};
TargetSet.prototype.storeProperty = function (name, value) {
};
TargetSet.prototype.getGeometry = function () {
    return null;
};
TargetSet.prototype.getBoundingRect = function () {
    if (this.targets.length <= 0) return null;
    var rect = this.targets[0].getBoundingRect();
    for (var i = 1; i < this.targets.length; i ++) {
        var r = this.targets[i].getBoundingRect();
        rect2 = {
            x: Math.min(rect.x, r.x),
            y: Math.min(rect.y, r.y)
        };
        rect2.width = Math.max(0, Math.max(rect.x + rect.width, r.x + r.width) - rect2.x);
        rect2.height = Math.max(0, Math.max(rect.y + rect.height, r.y + r.height) - rect2.y);

        rect = rect2;
    }
    return rect;
};
TargetSet.prototype.setGeometry = function (geo) {
};

TargetSet.prototype.moveBy = function (x, y, zoomAware) {
    for (i in this.targets) this.targets[i].moveBy(x, y, true);
};

TargetSet.prototype.containsControllerId = function (id) {
    return this.targetIds.indexOf(id) >= 0;
};

TargetSet.prototype.setPositionSnapshot = function () {
    this._pSnapshot = {lastDX: 0, lastDY: 0};
};
TargetSet.prototype.moveFromSnapshot = function (dx, dy) {
    this.moveBy(dx - this._pSnapshot.lastDX, dy - this._pSnapshot.lastDY);
    this._pSnapshot.lastDX = dx;
    this._pSnapshot.lastDY = dy;
};
TargetSet.prototype.clearPositionSnapshot = function () {
    this._pSnapshot = {lastDX: 0, lastDY: 0};
};

TargetSet.prototype.getName = function () {
    return "Multiple objects";
};
TargetSet.prototype.deleteTarget = function () {
    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(t, true);
    }
    for (i in this.targets) this.targets[i].deleteTarget();
};

function compareRectX(a, b) {
	var rectA = a.getBoundingRect();
	var rectB = b.getBoundingRect();

	return (rectA.x - rectB.x);
}

TargetSet.prototype.makeSameHorizontalSpace = function () {
    var minX = Number.MAX_VALUE;
	var maxX = 0;
	var nObjects = 0;
	var objectsWidth = 0;

	var orderedList = new Array();

    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        if (rect.x < minX) {
            minX = rect.x;
        }

        if ((rect.x + rect.width) > maxX) {
            maxX = rect.x + rect.width;
        }

		objectsWidth += rect.width;

		nObjects ++;

		orderedList.push(this.targets[i]);
    }

	orderedList.sort(compareRectX);

	var horizontalSpace = (maxX - minX - objectsWidth) / (nObjects - 1);

	var currentX = minX;

    for (var t = 0; t < orderedList.length; t ++) {
        var rect = orderedList[t].getBoundingRect();

		var delta = Math.round(currentX - rect.x);

		orderedList[t].moveBy(delta, 0, true);

		currentX = currentX + rect.width + horizontalSpace;
    }

	this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};

function compareRectY(a, b) {
	var rectA = a.getBoundingRect();
	var rectB = b.getBoundingRect();

	return (rectA.y - rectB.y);
}

TargetSet.prototype.makeSameVerticalSpace = function () {
    var minY = Number.MAX_VALUE;
	var maxY = 0;
	var nObjects = 0;
	var objectsHeight = 0;

	var orderedList = new Array();

    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        if (rect.y < minY) {
            minY = rect.y;
        }

        if ((rect.y + rect.height) > maxY) {
            maxY = rect.y + rect.height;
        }

		objectsHeight += rect.height;

		nObjects ++;

		orderedList.push(this.targets[i]);
    }

	orderedList.sort(compareRectY);

	var verticalSpace = (maxY - minY - objectsHeight) / (nObjects - 1);

	var currentY = minY;

    for (var t = 0; t < orderedList.length; t ++) {
        var rect = orderedList[t].getBoundingRect();

		var delta = Math.round(currentY - rect.y);

		orderedList[t].moveBy(0, delta, true);

		currentY = currentY + rect.height + verticalSpace;
    }

	this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};

TargetSet.prototype.alignLeft = function () {
    var mostTarget = null;
    var most = Number.MAX_VALUE;
    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        if (rect.x < most) {
            most = rect.x;
            mostTarget = this.targets[i];
        }
    }
    for (var i in this.targets) {
        if (this.targets[i] == mostTarget) continue;
        var rect = this.targets[i].getBoundingRect();
        var delta = most - rect.x;
        this.targets[i].moveBy(Math.round(delta), 0, true);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};


TargetSet.prototype.alignTop = function () {
    var mostTarget = null;
    var most = Number.MAX_VALUE;
    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        if (rect.y < most) {
            most = rect.y;
            mostTarget = this.targets[i];
        }
    }
    for (var i in this.targets) {
        if (this.targets[i] == mostTarget) continue;
        var rect = this.targets[i].getBoundingRect();
        var delta = most - rect.y;
        this.targets[i].moveBy(0, Math.round(delta), true);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};


TargetSet.prototype.alignCenter = function () {
    var most = Number.MAX_VALUE;
    var farest = 0 - Number.MAX_VALUE;

    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        if (rect.x < most) {
            most = rect.x;
        }
        if (farest < rect.x + rect.width) {
            farest = rect.x + rect.width;
        }
    }
    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        var delta = (farest - most - rect.width) / 2 + most - rect.x;
        this.targets[i].moveBy(Math.round(delta), 0, true);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};

TargetSet.prototype.alignMiddle = function () {
    var most = Number.MAX_VALUE;
    var farest = 0 - Number.MAX_VALUE;

    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        if (rect.y < most) {
            most = rect.y;
        }
        if (farest < rect.y + rect.height) {
            farest = rect.y + rect.height;
        }
    }
    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        var delta = (farest - most - rect.height) / 2 + most - rect.y;
        this.targets[i].moveBy(0, Math.round(delta), true);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};

TargetSet.prototype.alignRight = function () {
    var farestTarget = null;
    var farest = 0 - Number.MAX_VALUE;

    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        if (farest < rect.x + rect.width) {
            farest = rect.x + rect.width;
            farestTarget = this.targets[i];
        }
    }
    for (var i in this.targets) {
        if (this.targets[i] == farestTarget) continue;
        var rect = this.targets[i].getBoundingRect();
        var delta = farest - rect.width - rect.x;
        this.targets[i].moveBy(Math.round(delta), 0, true);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};


TargetSet.prototype.alignBottom = function () {
    var farestTarget = null;
    var farest = 0 - Number.MAX_VALUE;

    for (var i in this.targets) {
        var rect = this.targets[i].getBoundingRect();
        if (farest < rect.y + rect.height) {
            farest = rect.y + rect.height;
            farestTarget = this.targets[i];
        }
    }
    for (var i in this.targets) {
        if (this.targets[i] == farestTarget) continue;
        var rect = this.targets[i].getBoundingRect();
        var delta = farest - rect.height - rect.y;
        this.targets[i].moveBy(0, Math.round(delta), true);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};
TargetSet.prototype.makeSameWidth = function () {
    var mostTarget = null;
    var most = Number.MIN_VALUE;
    for (var i in this.targets) {
        var box = this.targets[i].getProperty("box");
        if (!box) continue;
        if (box.w > most) {
            most = box.w;
            mostTarget = this.targets[i];
        }
    }
    for (var i in this.targets) {
        if (this.targets[i] == mostTarget) continue;

        var box = this.targets[i].getProperty("box");
        if (!box) continue;

        box.w = most;
        this.targets[i].setProperty("box", box);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};
TargetSet.prototype.makeSameHeight = function () {
    var mostTarget = null;
    var most = Number.MIN_VALUE;
    for (var i in this.targets) {
        var box = this.targets[i].getProperty("box");
        if (!box) continue;
        if (box.h > most) {
            most = box.h;
            mostTarget = this.targets[i];
        }
    }
    for (var i in this.targets) {
        if (this.targets[i] == mostTarget) continue;

        var box = this.targets[i].getProperty("box");
        if (!box) continue;

        box.h = most;
        this.targets[i].setProperty("box", box);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};

TargetSet.prototype.makeSameMinWidth = function () {
    var mostTarget = null;
    var most = Number.MAX_VALUE;
    for (var i in this.targets) {
        var box = this.targets[i].getProperty("box");
        if (!box) continue;
        if (box.w < most) {
            most = box.w;
            mostTarget = this.targets[i];
        }
    }
    for (var i in this.targets) {
        if (this.targets[i] == mostTarget) continue;

        var box = this.targets[i].getProperty("box");
        if (!box) continue;

        box.w = most;
        this.targets[i].setProperty("box", box);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};
TargetSet.prototype.makeSameMinHeight = function () {
    var mostTarget = null;
    var most = Number.MAX_VALUE;
    for (var i in this.targets) {
        var box = this.targets[i].getProperty("box");
        if (!box) continue;
        if (box.h < most) {
            most = box.h;
            mostTarget = this.targets[i];
        }
    }
    for (var i in this.targets) {
        if (this.targets[i] == mostTarget) continue;

        var box = this.targets[i].getProperty("box");
        if (!box) continue;

        box.h = most;
        this.targets[i].setProperty("box", box);
    }
    this.canvas.invalidateEditors();

    for (var t in this.targets) {
        this.canvas.snappingHelper.updateSnappingGuide(this.targets[t]);
    }
};


TargetSet.prototype.bringForward = function () {
    this.canvas.run(function () {
        for (var target of this.targets) target.bringForward();
    }, this, Util.getMessage("action.bring.forward"));
};
TargetSet.prototype.bringToFront = function () {
    this.canvas.run(function () {
        for (var target of this.targets) target.bringToFront();
    }, this, Util.getMessage("action.bring.to.front"));
};
TargetSet.prototype.sendBackward = function () {
    this.canvas.run(function () {
        for (var target of this.targets) target.sendBackward();
    }, this, Util.getMessage("action.send.backward"));
};
TargetSet.prototype.sendToBack = function () {
    this.canvas.run(function () {
        for (var target of this.targets) target.sendToBack();
    }, this, Util.getMessage("action.send.to.back"));
};
TargetSet.prototype.createTransferableData = function () {
    var node = this.canvas.ownerDocument.createElementNS(PencilNamespaces.svg, "g");

    for (i in this.targets) node.appendChild(this.targets[i].createTransferableData().dataNode);

    return {type: TargetSetXferHelper.MIME_TYPE,
            isSVG: true,
            dataNode: node
           };
};
TargetSet.prototype.processExportingTransferableProperties = function () {
    for (t in this.targets) {
        this.targets[t].processExportingTransferableProperties();
    }
};
TargetSet.prototype.processImportedTransferableProperties = function () {
    for (t in this.targets) {
        this.targets[t].processImportedTransferableProperties();
    }
};
TargetSet.prototype.lock = function () {
    for (i in this.targets) if (this.targets[i].lock) this.targets[i].lock();
};
TargetSet.prototype.markAsMoving = function (moving) {
    for (i in this.targets) this.targets[i].markAsMoving(moving);
};

TargetSet.prototype.getAttachContainer = function () {
    return this._container;
};
TargetSet.prototype.getAttachSlots = function () {
    var r = [];
    if (this._container) {
        var props = this._container.getPropertyGroups();
        for (var t in props) {
            for (var k in props[t].properties) {
                var p = props[t].properties[k];
                if (p.type == Attachment) {
                    r.push(p);
                }
            }
        }
    }
    return r;
};
TargetSet.prototype.supportAttach = function () {
    if (this.targets.length != 2) return false;

    var found = 0;
    this._container = null;

    for (var i = 0; i < this.targets.length; i++) {
        var c = 0;
        var target = this.targets[i];
        var props = target.getPropertyGroups();
        for (var t in props) {
            for (var k in props[t].properties) {
                var p = props[t].properties[k];
                if (p.type == Attachment) {
                    c++;
                }
            }
        }

        if (!this._container && c > 0) {
            this._container = target;
            found = i;
        } else if (this._container && c > 0) {
            return false;
        }
    }

    if (this._container) {
        this._container._target = this.targets[1 - found];
    }
    return this._container != null && this._container._target.constructor != Group;
};

TargetSet.prototype.invalidateInboundConnections = function () {
    for (t in this.targets) {
        this.targets[t].invalidateInboundConnections();
    }
};
TargetSet.prototype.invalidateOutboundConnections = function () {
    for (t in this.targets) {
        this.targets[t].invalidateOutboundConnections();
    }
};
TargetSet.prototype.getSnappingGuide = function () {
    var vertical = [];
    var horizontal = [];

    for (target of this.targets) {
        if (!target.getSnappingGuide) continue;
        var guide = target.getSnappingGuide();
        if (!guide) continue;

        if (guide.horizontal && guide.horizontal.length > 0) horizontal = horizontal.concat(guide.horizontal);
        if (guide.vertical && guide.vertical.length > 0) vertical = vertical.concat(guide.vertical);
    }

    return {
        vertical: vertical, horizontal: horizontal
    };
};
