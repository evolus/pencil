/**
 * Connector handle attachment and rerouting for the MCP editing tools.
 * See ADR-0005 (.project-info/mcp-implementation/adr/0005-connector-handle-attachment.md).
 */

var canvasHelper = require("./canvas-helper.js");

var ATTACHMENT_KEYS = ["attachTo", "outlet"];

function isAttachmentValue(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/*
 * Checks an attachment object against the property definition only, so it can run
 * before the target shapes exist (insert_shapes resolves targets after inserting).
 */
function validateAttachmentValue(pdef, value) {
    if (pdef.type !== Handle) {
        return "attachment objects are only accepted on Handle properties.";
    }
    if (!pdef.meta.connectTo) {
        return "handle '" + pdef.name + "' cannot be attached to a shape (the stencil declares no p:connectTo); only an 'x,y' position is accepted.";
    }
    var unknownKeys = Object.keys(value).filter(function (k) { return ATTACHMENT_KEYS.indexOf(k) < 0; });
    if (unknownKeys.length > 0) {
        return "unknown attachment key(s) " + unknownKeys.join(", ") + ". Expected { attachTo, outlet? }.";
    }
    if (typeof value.attachTo !== "string" || value.attachTo.trim() === "") {
        return "'attachTo' must be the id of the shape to attach to.";
    }
    if (value.outlet !== undefined && (typeof value.outlet !== "string" || value.outlet.trim() === "")) {
        return "'outlet' must be a non-empty outlet id, or omitted to use the outlet nearest to the other end.";
    }
    return null;
}

function toPagePoint(canvas, node, x, y) {
    return Svg.pointInCTM(x, y, node.getTransformToElement(canvas.drawingLayer));
}

function shapeCenter(canvas, node) {
    var b = node.getBBox();
    return toPagePoint(canvas, node, b.x + b.width / 2, b.y + b.height / 2);
}

/*
 * Outlet ids with page coordinates. Outlets are computed per instance (they depend on
 * the shape's box), by the stencil's getConnectorOutlets action or the nine standard
 * bounding outlets.
 */
function listOutlets(canvas, node) {
    var target = canvas.createControllerFor(node);
    return target.getConnectorOutlets().map(function (o) {
        var p = toPagePoint(canvas, node, o.x, o.y);
        return { id: o.id, x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
    });
}

/*
 * Outlet ids of a shape at its default size, so an agent can name an outlet in the same
 * insert_shapes call that creates the shape. The stencil's getConnectorOutlets action runs
 * on a detached instance built the way Canvas.insertShapeImpl_ builds one, but never added
 * to the page. Some stencils derive outlets from properties, so the placed shape stays
 * authoritative (find_shapes_in_canvas with includeOutlets).
 */
function defaultOutletIds(canvas, shapeDef) {
    var doc = canvas.ownerDocument;
    var node = doc.createElementNS(PencilNamespaces.svg, "g");
    node.setAttributeNS(PencilNamespaces.p, "p:type", "Shape");
    node.setAttributeNS(PencilNamespaces.p, "p:def", shapeDef.id);
    node.appendChild(doc.createElementNS(PencilNamespaces.p, "p:metadata"));
    canvas.invalidateShapeContent(node, shapeDef);
    return new Shape(canvas, node, shapeDef).getConnectorOutlets().map(function (o) { return o.id; });
}

/*
 * Resolves the target of an attachment on the connector's page. Only shapes can be
 * targets, as in the desktop, where Connector.getMatchingOutlets scans Shape nodes only.
 * targetRef is the reference as the caller wrote it: insert_shapes resolves a client id to
 * a new engine id that the caller never sees when the call fails, so errors name targetRef.
 * Returns { node } or { error }.
 */
function resolveAttachmentTarget(canvas, connectorNode, targetId, outletId, targetRef) {
    var name = targetRef || targetId;
    var node = canvasHelper.findElementById(canvas.drawingLayer, targetId);
    if (!node) {
        return { error: "no shape with id '" + name + "' on this page (handles can only attach to shapes on the same page)." };
    }
    if (!(canvas.createControllerFor(node) instanceof Shape)) {
        return { error: "'" + name + "' is a group; handles can only attach to shapes." };
    }
    if (node === connectorNode) {
        return { error: "a shape cannot attach a handle to itself." };
    }
    var outletIds = listOutlets(canvas, node).map(function (o) { return o.id; });
    if (outletIds.length === 0) {
        return { error: "shape '" + name + "' has no connector outlets." };
    }
    if (outletId !== undefined && outletIds.indexOf(outletId) < 0) {
        return { error: "shape '" + name + "' has no outlet '" + outletId + "'. Valid outlets: " + outletIds.join(", ") + "." };
    }
    return { node: node };
}

/*
 * The point the line comes from, used to pick the nearest outlet when none is given.
 * A connector without a box (Common Free Line) runs between its connectable handles,
 * so the other end is the other handle's target, or that handle's position. A handle
 * on a shape with a box (flowchart output pins, balloon pins) starts at the shape body.
 */
function lineOriginPoint(canvas, connector, propName, plannedTargets) {
    if (connector.def.propertyMap.box) {
        return shapeCenter(canvas, connector.svg);
    }
    var otherName = null;
    for (var name in connector.def.propertyMap) {
        var p = connector.def.propertyMap[name];
        if (name !== propName && p.type === Handle && p.meta.connectTo) {
            otherName = name;
            break;
        }
    }
    if (!otherName) {
        return shapeCenter(canvas, connector.svg);
    }
    if (plannedTargets[otherName]) {
        return shapeCenter(canvas, plannedTargets[otherName]);
    }
    var other = connector.getProperty(otherName);
    if (other.isConnected()) {
        var attachedNode = canvasHelper.findElementById(canvas.drawingLayer, other.meta.connectedShapeId);
        if (attachedNode) return shapeCenter(canvas, attachedNode);
    }
    return toPagePoint(canvas, connector.svg, other.x, other.y);
}

function nearestOutletId(canvas, targetNode, origin) {
    var best = null;
    var bestDist = Infinity;
    listOutlets(canvas, targetNode).forEach(function (o) {
        var d = (o.x - origin.x) * (o.x - origin.x) + (o.y - origin.y) * (o.y - origin.y);
        if (d < bestDist) {
            bestDist = d;
            best = o.id;
        }
    });
    return best;
}

/*
 * Stores the attachment meta of each request: { connector, propName, targetNode, outletId? }.
 * Handle position and via point are left to Shape.invalidateOutboundConnections, run by
 * rerouteConnections, so they come from the same engine code as a desktop snap.
 * Requests with an explicit outlet go first, so auto outlets can see where the other
 * end of the same connector is attached. Returns the outlet id chosen per request.
 */
function storeAttachments(canvas, requests) {
    var ordered = requests.filter(function (r) { return r.outletId !== undefined; })
        .concat(requests.filter(function (r) { return r.outletId === undefined; }));

    ordered.forEach(function (r) {
        var outletId = r.outletId;
        if (outletId === undefined) {
            var planned = {};
            requests.forEach(function (o) {
                if (o.connector.svg === r.connector.svg) planned[o.propName] = o.targetNode;
            });
            outletId = nearestOutletId(canvas, r.targetNode, lineOriginPoint(canvas, r.connector, r.propName, planned));
        }
        var handle = r.connector.getProperty(r.propName);
        handle.meta = {
            connectedShapeId: r.targetNode.id,
            connectedOutletId: outletId
        };
        r.connector.storeProperty(r.propName, handle);
        r.resolvedOutletId = outletId;
    });

    return requests.map(function (r) { return r.resolvedOutletId; });
}

/*
 * Mirrors the end of a desktop move in Canvas.js. Shape.moveBy does not reroute
 * connections and no listener of p:ShapeGeometryModified does either, so every MCP tool
 * that moves, resizes or attaches shapes calls this once at the end. prepareInvalidation
 * rebuilds the incoming-connection cache from the stored meta, and finishInvalidation
 * drops it, including a stale cache left behind by Shape.setProperty, which only builds
 * it when missing. Undo is paused because every connector end is set with setProperty,
 * which would save a step of its own.
 */
function rerouteConnections(canvas, targets) {
    if (targets.length === 0) return;
    canvas.careTaker.pause();
    Connector.prepareInvalidation(canvas);
    try {
        targets.forEach(function (t) {
            t.invalidateOutboundConnections();
            t.invalidateInboundConnections();
        });
    } finally {
        Connector.finishInvalidation(canvas);
        canvas.careTaker.resume();
    }
}

module.exports = {
    isAttachmentValue: isAttachmentValue,
    validateAttachmentValue: validateAttachmentValue,
    listOutlets: listOutlets,
    defaultOutletIds: defaultOutletIds,
    resolveAttachmentTarget: resolveAttachmentTarget,
    storeAttachments: storeAttachments,
    rerouteConnections: rerouteConnections
};
