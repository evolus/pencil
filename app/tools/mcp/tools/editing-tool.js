/**
 * Granular Canvas Mutation & Editing Tools Module
 * Defines and exports all interactive canvas manipulation tools:
 * - update_shapes: Selectively mutates properties, box geometry, coordinates, and z-order
 * - delete_shapes: Removes specified shapes from canvas with proper cleanup and undo memento
 * - insert_shapes: Appends new shapes onto existing canvas without clearing existing shapes
 * - select_shapes: Focuses and highlights specified shapes on active desktop canvas window
 */

var fs = require("fs");
var path = require("path");
var z = require("zod").z;
var BaseTool = require("./base-tool.js").BaseTool;
var canvasHelper = require("./canvas-helper.js");
var editingValidator = require("./editing-validator.js");
var documentTool = require("./document-tool.js");
var layoutHelper = require("./layout-helper.js");
var styleResolver = require("./style-resolver.js");
var connectorHelper = require("./connector-helper.js");
var AgentFeedback = (typeof window !== "undefined" && window.AgentFeedback) ||
                    (typeof global !== "undefined" && global.AgentFeedback) ||
                    require("../../../pencil-core/common/AgentFeedbackManager.js");

/*
 * Helper to generate and attach an inline visual preview to a mutation tool response.
 * If args.preview is true, captures a PNG preview of the updated canvas and returns
 * both the structured metadata and an MCP multimodal ImageContent block.
 */
async function attachPreviewIfRequested(args, target, appPane, resultPayload) {
    if (!args || !args.preview) {
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify(resultPayload, null, 2)
                }
            ]
        };
    }

    var previewResult = await documentTool.generatePagePreview(target.page, {
        appPane: appPane,
        format: "png",
        includeBase64: true
    });

    resultPayload.preview = previewResult.resultPayload;

    var contentBlocks = [
        {
            type: "text",
            text: JSON.stringify(resultPayload, null, 2)
        }
    ];

    if (previewResult.base64Data) {
        contentBlocks.push({
            type: "image",
            data: previewResult.base64Data,
            mimeType: "image/png"
        });
    }

    return {
        content: contentBlocks
    };
}

// =============================================================================
// Tool: update_shapes
// =============================================================================

/*
 * Structured shape element descriptor schema for insert_shapes.
 * Replaces opaque z.any() to provide explicit schema discovery and validation
 * for remote LLMs, while keeping properties and children flexible.
 */
var ShapeElementSchema = z.object({
    id: z.string().optional().describe("Client-provided temporary shape identifier. Mapped to the assigned engine UUID in the returned 'idMap'."),
    type: z.string().optional().describe("Stencil shape type identifier (e.g. 'Evolus.Common:Button', 'Evolus.Common:Label', 'Evolus.Bootstrap:Table')."),
    def: z.string().optional().describe("Legacy stencil definition identifier (deprecated, prefer 'type')."),
    x: z.number().optional().describe("X coordinate on canvas or delta offset within parent layout container (default: 0)."),
    y: z.number().optional().describe("Y coordinate on canvas or delta offset within parent layout container (default: 0)."),
    box: z.object({
        x: z.number().optional().describe("X coordinate offset (overridden by top-level 'x' if both specified)."),
        y: z.number().optional().describe("Y coordinate offset (overridden by top-level 'y' if both specified)."),
        w: z.number().optional().describe("Width dimension in pixels. Takes precedence over style-provided width and stencil defaults."),
        h: z.number().optional().describe("Height dimension in pixels. Takes precedence over style-provided height and stencil defaults.")
    }).optional().describe("Bounding box coordinates and dimensions. Top-level box.w and box.h take strict precedence over any dimensions defined by applied 'style' presets or stencil defaults. Partial dimensions (w alone or h alone) are automatically merged with baseline dimensions."),
    style: z.union([z.string(), z.array(z.string())]).optional().describe("Optional named style preset (or array of style names applied left-to-right) defined in the top-level 'styles' dictionary. When 'style' is specified, 'type' can be omitted because the style supplies it. If 'type' is also specified, it must match the style's shape type."),
    properties: z.record(z.any()).optional().describe("Optional custom shape properties dictionary (e.g. { 'label': 'Submit', 'fillColor': '#2563ebff' }). All shape properties are completely optional; Pencil automatically applies stencil-defined defaults for any omitted properties or if 'properties' is omitted entirely. Only declare properties you want to customize. For ImageData properties (e.g. 'url', 'imageData'), specify collection resources directly via 'collection://[@collectionId/]path/to/resource' or bare '@collectionId/path/to/resource' (e.g. 'collection://@lucideIcons/search.svg', '@lucideIcons/search.svg', or 'collection://icons/search.svg' within the shape's own collection). Pre-flight validation checks resource existence on disk and delivers Levenshtein fuzzy suggestions on typos. Connectable Handle properties (e.g. 'startPin' / 'endPin' of a connector, flowchart 'outputPin1') also accept { attachTo: '<shape id, or the id of another element in this call>', outlet?: '<outlet id>' } to attach the handle to an outlet of that shape; omit 'outlet' to use the outlet nearest to the other end of the line."),
    children: z.array(z.any()).optional().describe("Nested child element descriptors for group shapes (@group)."),
    group: z.boolean().optional().describe("On an @group with at least 2 children: true creates a real Pencil group that is selected, moved and linked as one shape (its 'id' maps to the group UUID in 'idMap'). Default false: the children are placed and stay separate shapes. Use it only when the cluster must act as one shape, e.g. a card that links to a page while a button inside it links elsewhere."),
    layout: z.enum(["vertical", "horizontal", "column", "row", "none"]).optional().describe("Automated layout mode for @group elements: 'vertical' (or 'column') stacks children top-to-bottom; 'horizontal' (or 'row') stacks children left-to-right; 'none' or omitted preserves manual x/y coordinates. When layout is active, child elements only need to specify dimensions ('box.w', 'box.h' or properties.box) without manual coordinate calculation."),
    gap: z.number().optional().describe("Spacing in pixels between consecutive children along the layout axis (default: 0). Applicable only when layout is 'vertical' or 'horizontal'; must not be specified on null/unmanaged groups."),
    padding: z.union([
        z.number(),
        z.object({
            top: z.number().optional(),
            right: z.number().optional(),
            bottom: z.number().optional(),
            left: z.number().optional()
        })
    ]).optional().describe("Inner padding around the layout container in pixels (number for uniform padding or { top, right, bottom, left } object; default: 0)."),
    align: z.enum(["start", "center", "end"]).optional().describe("Cross-axis alignment for children in layout groups: 'start' (top/left), 'center', or 'end' (bottom/right). Applicable only when layout is 'vertical' or 'horizontal'; must not be specified on null/unmanaged groups.")
});

// =============================================================================
// Tool: update_shapes
// =============================================================================

function UpdateShapesTool() {
    BaseTool.call(
        this,
        "update_shapes",
        "Selectively mutates properties, geometry dimensions, positioning (relative or absolute), and stacking order (z-order) of existing shapes on the active or specified canvas page. Targets can be specified by exact DOM engine UUID ('shapeId'), semantic search query ('query: { text, label, type }' with single-match safety guard), or active GUI selection ('target: \"selected\"'). For shapes with ImageData properties (e.g. icon/image shapes with 'url' or 'imageData'), provide collection resources directly using the URI pattern: 'collection://[@collectionId/]path/to/resource' or bare '@collectionId/path/to/resource' (e.g. 'collection://@lucideIcons/search.svg', '@lucideIcons/search.svg', or 'collection://icons/search.svg' within the shape's own collection). Pre-flight validation verifies resource existence on disk and provides Levenshtein fuzzy candidate suggestions on typos.",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            shapes: z.array(
                z.object({
                    shapeId: z.string().optional().describe("The ID of the target shape to modify (assigned engine UUID)."),
                    query: z.object({
                        text: z.string().optional().describe("Substring to match in shape text, label, or content properties."),
                        label: z.string().optional().describe("Substring to match in shape label property."),
                        type: z.string().optional().describe("Stencil type identifier or suffix (e.g. 'Button').")
                    }).optional().describe("Semantic query to dynamically resolve a target shape on the target canvas. Fails safely if multiple shapes match."),
                    target: z.enum(["selected"]).optional().describe("Set to 'selected' to target currently selected shape(s) in the desktop GUI window."),
                    properties: z.record(z.any()).optional().describe("Key-value dictionary of properties to update (e.g. {'label': 'Submit', 'fillColor': '#2563eb'}). For ImageData properties (e.g. 'url' or 'imageData'), provide collection resources directly via 'collection://[@collectionId/]path/to/resource' or bare '@collectionId/path/to/resource' (e.g. 'collection://@lucideIcons/search.svg' or 'collection://icons/search.svg' for shape's own collection). Pre-flight validation verifies file existence and offers Levenshtein fuzzy suggestions on typos. A connectable Handle property accepts { attachTo: '<shape id>', outlet?: '<outlet id>' } to attach it to an outlet of another shape on the same page (outlet omitted: nearest to the other end of the line); an 'x,y' string detaches it. Outlet ids come from find_shapes_in_canvas with includeOutlets: true."),
                    box: z.object({
                        x: z.number().optional().describe("New absolute X coordinate on canvas."),
                        y: z.number().optional().describe("New absolute Y coordinate on canvas."),
                        dx: z.number().optional().describe("Relative delta X to move."),
                        dy: z.number().optional().describe("Relative delta Y to move."),
                        w: z.number().optional().describe("New width dimension."),
                        h: z.number().optional().describe("New height dimension.")
                    }).optional().describe("Geometric dimensions and position updates."),
                    zOrder: z.enum(["bringForward", "sendBackward", "bringToFront", "sendToBack"]).optional().describe("Stacking order reordering.")
                })
            ).describe("List of shape update specifications."),
            preview: z.boolean().optional().default(false).describe("If true, automatically generates and returns a multimodal visual preview (PNG) of the updated canvas in the same turn.")
        }
    );
}
UpdateShapesTool.prototype = new BaseTool();

UpdateShapesTool.prototype.execute = async function (args, context) {
    args = args || {};
    var shapeUpdates = args.shapes || [];

    /*
     * Pre-flight validation on shapeUpdates payload:
     * Validates non-empty array, valid targeting criteria (shapeId, query, or target: 'selected'),
     * valid numeric box values, and property formats.
     */
    var validationResult = editingValidator.validateUpdateShapes(shapeUpdates);
    if (validationResult.errors.length > 0) {
        throw new Error("Validation failed for update_shapes (" + validationResult.errors.length + " error" + (validationResult.errors.length > 1 ? "s" : "") + "):\n" + validationResult.errors.map(function (e) { return "  - " + e; }).join("\n"));
    }

    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    canvasHelper.showTargetPage(appPane, target);
    var canvas = target.canvas;

    var updated = [];
    var updatedRecords = [];
    var notFound = [];
    var geometryModified = false;

    /*
     * Targets are resolved and property literals checked against each target's
     * stencil definition before anything is changed. The undo memento is saved
     * once at the end, so failing halfway through would leave changes on the
     * canvas that the user cannot undo as one step.
     */
    var resolvedTargets = [];
    var propertyErrors = [];

    for (var i = 0; i < shapeUpdates.length; i++) {
        var update = shapeUpdates[i];
        if (!update) continue;

        var targetIds = [];
        if (update.shapeId) {
            targetIds.push(update.shapeId);
        } else if (update.target === "selected") {
            var selected = canvasHelper.getSelectedTargets(canvas);
            if (selected.length === 0) {
                throw new Error("No shapes currently selected on the active canvas. Please select a shape in Pencil or specify a shapeId/query.");
            }
            for (var sIdx = 0; sIdx < selected.length; sIdx++) {
                if (selected[sIdx].id) targetIds.push(selected[sIdx].id);
            }
        } else if (update.query) {
            var qResult = canvasHelper.findTargetShapeByQuery(canvas.drawingLayer, update.query);
            if (qResult.ambiguous) {
                var candidateIds = qResult.matches.map(function (m) { return m.id; }).join(", ");
                throw new Error("Ambiguous query for update_shapes: query " + JSON.stringify(update.query) + " matched " + qResult.totalFound + " shapes (" + candidateIds + "). Please specify an exact shapeId or refine query criteria.");
            }
            if (!qResult.shape) {
                notFound.push("query:" + JSON.stringify(update.query));
                continue;
            }
            targetIds.push(qResult.shape.id);
        }

        for (var tIdx = 0; tIdx < targetIds.length; tIdx++) {
            var targetShapeId = targetIds[tIdx];
            var svgNode = canvasHelper.findElementById(canvas.drawingLayer, targetShapeId);
            if (!svgNode) {
                notFound.push(targetShapeId);
                continue;
            }

            var shape = null;
            if (typeof canvas.createControllerFor === "function") {
                shape = canvas.createControllerFor(svgNode);
            }
            if ((!shape || typeof shape.setProperty !== "function") && typeof Shape !== "undefined") {
                try {
                    shape = new Shape(canvas, svgNode);
                } catch (err) {
                    shape = null;
                }
            }

            if (!shape) {
                notFound.push(targetShapeId);
                continue;
            }

            var attachments = [];
            if (update.properties && shape.def) {
                for (var checkName in update.properties) {
                    var checkDef = shape.def.getProperty(checkName);
                    if (!checkDef) continue;
                    var checkVal = update.properties[checkName];
                    var errPrefix = "shapes[" + i + "] (" + targetShapeId + ").properties." + checkName + ": ";
                    if (connectorHelper.isAttachmentValue(checkVal)) {
                        var attachErr = connectorHelper.validateAttachmentValue(checkDef, checkVal);
                        var resolvedAttach = attachErr ? null : connectorHelper.resolveAttachmentTarget(canvas, svgNode, checkVal.attachTo, checkVal.outlet);
                        if (resolvedAttach && resolvedAttach.error) attachErr = resolvedAttach.error;
                        if (attachErr) {
                            propertyErrors.push(errPrefix + "attachment error - " + attachErr);
                        } else {
                            attachments.push({ propName: checkName, targetNode: resolvedAttach.node, outletId: checkVal.outlet });
                        }
                        continue;
                    }
                    var formatErr = editingValidator.validatePropertyValueFormat(checkDef, checkName, checkVal);
                    if (formatErr) {
                        propertyErrors.push(errPrefix + formatErr);
                    }
                }
            }

            resolvedTargets.push({ update: update, shapeId: targetShapeId, svgNode: svgNode, shape: shape, attachments: attachments });
        }
    }

    if (propertyErrors.length > 0) {
        throw new Error("Validation failed for update_shapes (" + propertyErrors.length + " error" + (propertyErrors.length > 1 ? "s" : "") + "), no shapes were changed:\n" + propertyErrors.map(function (e) { return "  - " + e; }).join("\n"));
    }

    canvas.careTaker.pause();
    try {
        for (var rIdx = 0; rIdx < resolvedTargets.length; rIdx++) {
            var update = resolvedTargets[rIdx].update;
            var targetShapeId = resolvedTargets[rIdx].shapeId;
            var svgNode = resolvedTargets[rIdx].svgNode;
            var shape = resolvedTargets[rIdx].shape;
            // 1. Update properties
            if (update.properties && typeof update.properties === "object") {
                for (var propName in update.properties) {
                    if (!update.properties.hasOwnProperty(propName)) continue;
                    var rawVal = update.properties[propName];
                    if (connectorHelper.isAttachmentValue(rawVal)) continue;

                    if (shape.def && typeof shape.def.getProperty === "function") {
                        var pdef = shape.def.getProperty(propName);
                        if (pdef && pdef.type && typeof pdef.type.fromString === "function") {
                            var parsedVal = pdef.type.fromString(String(rawVal));

                            if (pdef.type.performIntialProcessing) {
                                let newVal = pdef.type.performIntialProcessing(parsedVal, shape.def);
                                if (newVal) parsedVal = newVal;
                            }

                            shape.setProperty(propName, parsedVal);
                        } else if (typeof shape.setProperty === "function") {
                            shape.setProperty(propName, rawVal);
                        }
                    } else if (typeof shape.setProperty === "function") {
                        shape.setProperty(propName, rawVal);
                    }
                }
            }

            // 2. Update dimensions (w, h)
            if (update.box) {
                if (update.box.w !== undefined || update.box.h !== undefined) {
                    var curGeo = typeof shape.getGeometry === "function" ? shape.getGeometry() : null;
                    var curW = (curGeo && curGeo.dim && curGeo.dim.w) ? curGeo.dim.w : undefined;
                    var curH = (curGeo && curGeo.dim && curGeo.dim.h) ? curGeo.dim.h : undefined;

                    if (curW === undefined || curH === undefined) {
                        var curPropBox = typeof shape.getProperty === "function" ? shape.getProperty("box") : null;
                        if (typeof curPropBox === "string") {
                            curPropBox = Dimension.fromString(curPropBox);
                        }
                        if (curPropBox) {
                            if (curW === undefined) curW = curPropBox.w;
                            if (curH === undefined) curH = curPropBox.h;
                        }
                    }

                    var newW = update.box.w !== undefined ? Number(update.box.w) : curW;
                    var newH = update.box.h !== undefined ? Number(update.box.h) : curH;

                    if (newW !== undefined && newH !== undefined && !isNaN(newW) && !isNaN(newH) && newW > 0 && newH > 0) {
                        if (typeof shape.scaleTo === "function") {
                            shape.scaleTo(newW, newH);
                        } else if (typeof Dimension !== "undefined" && typeof shape.setProperty === "function") {
                            shape.setProperty("box", new Dimension(newW, newH));
                        }
                        geometryModified = true;
                    }
                }

                // 3. Update position (relative dx/dy or absolute x/y)
                if (update.box.dx !== undefined || update.box.dy !== undefined || update.box.x !== undefined || update.box.y !== undefined) {
                    var targetNode = (shape && shape.svg) || svgNode;
                    var curTransform = targetNode.getAttribute("transform") || "";
                    var curMatrix = canvasHelper.parseMatrix(curTransform);

                    var finalX = curMatrix.e;
                    var finalY = curMatrix.f;

                    if (update.box.dx !== undefined || update.box.dy !== undefined) {
                        finalX += (Number(update.box.dx) || 0);
                        finalY += (Number(update.box.dy) || 0);
                    } else {
                        if (update.box.x !== undefined) finalX = Number(update.box.x);
                        if (update.box.y !== undefined) finalY = Number(update.box.y);
                    }

                    if (typeof Svg !== "undefined" && typeof Svg.ensureCTM === "function") {
                        Svg.ensureCTM(targetNode, { a: curMatrix.a, b: curMatrix.b, c: curMatrix.c, d: curMatrix.d, e: finalX, f: finalY });
                    } else {
                        targetNode.setAttribute("transform", "matrix(" + [curMatrix.a, curMatrix.b, curMatrix.c, curMatrix.d, finalX, finalY].join(",") + ")");
                    }

                    geometryModified = true;
                }
            }

            // 4. Update stacking order (zOrder)
            if (update.zOrder) {
                if (update.zOrder === "bringForward" && typeof shape.bringForward === "function") {
                    shape.bringForward();
                } else if (update.zOrder === "sendBackward" && typeof shape.sendBackward === "function") {
                    shape.sendBackward();
                } else if (update.zOrder === "bringToFront" && typeof shape.bringToFront === "function") {
                    shape.bringToFront();
                } else if (update.zOrder === "sendToBack" && typeof shape.sendToBack === "function") {
                    shape.sendToBack();
                }
            }

            updated.push(targetShapeId);

            var updatedBox = null;
            if (shape && typeof shape.getBoundingRect === "function") {
                try {
                    var r = shape.getBoundingRect();
                    if (r) updatedBox = { x: r.x, y: r.y, w: r.width, h: r.height };
                } catch (e) {}
            }
            updatedRecords.push({
                id: targetShapeId,
                box: updatedBox
            });
        }

        /*
         * Attachments are stored after every property and box change of the call, so an
         * omitted outlet is chosen from the final positions. The reroute pass then places
         * attached handles and makes connectors follow moved or resized shapes.
         */
        var attachRequests = [];
        resolvedTargets.forEach(function (rt) {
            rt.attachments.forEach(function (a) {
                attachRequests.push({ connector: rt.shape, shapeId: rt.shapeId, propName: a.propName, targetNode: a.targetNode, outletId: a.outletId });
            });
        });
        var attachedOutlets = connectorHelper.storeAttachments(canvas, attachRequests);
        connectorHelper.rerouteConnections(canvas, resolvedTargets.map(function (rt) { return rt.shape; }));
        var attached = attachRequests.map(function (r, idx) {
            return { shapeId: r.shapeId, handle: r.propName, attachTo: r.targetNode.id, outlet: attachedOutlets[idx] };
        });
    } finally {
        canvas.careTaker.resume();
        canvas._saveMemento("Update shapes via MCP");
    }

    /*
     * Refresh canvas editors and notify modified state.
     * 'p:ShapeGeometryModified' refreshes the geometry toolbars; it does not reroute
     * connectors (rerouteConnections above does). Fired at most once per call, and only
     * if at least one shape was moved or resized.
     */
    if (geometryModified && typeof Dom !== "undefined" && typeof Dom.emitEvent === "function") {
        Dom.emitEvent("p:ShapeGeometryModified", canvas.element || canvas, { setter: null });
    }
    if (typeof canvas.invalidateEditors === "function") canvas.invalidateEditors();
    if (typeof canvas._sayTargetChanged === "function") canvas._sayTargetChanged();
    if (typeof canvas._sayContentModified === "function") canvas._sayContentModified();

    // Telemetry: broadcast updated shapes
    if (AgentFeedback && typeof AgentFeedback.notifyShapesUpdated === "function" && updated.length > 0) {
        AgentFeedback.notifyShapesUpdated(target.pageId, updatedRecords.length > 0 ? updatedRecords : updated);
    }
    var responseMsg = "Successfully updated " + updated.length + " shape(s).";
    if (updated.length === 0 && notFound.length > 0) {
        responseMsg = "None of the specified targets (" + notFound.join(", ") + ") were found on page '" + target.pageId + "'. Note: when mutating shapes, use engine UUIDs ('shapeId') from 'idMap', semantic query ('query: { text, label, type }'), or active GUI selection ('target: \"selected\"').";
    }

    var resultPayload = {
        pageId: target.pageId,
        updatedCount: updated.length,
        updated: updated,
        notFound: notFound,
        attached: attached.length > 0 ? attached : undefined,
        warnings: validationResult.warnings.length > 0 ? validationResult.warnings : undefined,
        message: responseMsg
    };

    return await attachPreviewIfRequested(args, target, appPane, resultPayload);
};

// =============================================================================
// Tool: delete_shapes
// =============================================================================

function DeleteShapesTool() {
    BaseTool.call(
        this,
        "delete_shapes",
        "Removes specified shapes from the target page canvas, clearing selection and capturing undo memento. Targets can be specified by exact IDs ('shapeIds'), semantic search criteria ('query: { text, label, type }'), or active desktop GUI selection ('target: \"selected\"').",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            shapeIds: z.array(z.string()).optional().describe("Array of shape IDs to delete from the canvas."),
            query: z.object({
                text: z.string().optional().describe("Substring to match in shape text, label, or content properties."),
                label: z.string().optional().describe("Substring to match in shape label property."),
                type: z.string().optional().describe("Stencil type identifier or suffix (e.g. 'Button').")
            }).optional().describe("Semantic query to locate shapes to delete. Deletes all matching shapes."),
            target: z.enum(["selected"]).optional().describe("Set to 'selected' to delete currently selected shape(s) in the desktop GUI window."),
            preview: z.boolean().optional().default(false).describe("If true, automatically generates and returns a multimodal visual preview (PNG) of the updated canvas in the same turn.")
        }
    );
}
DeleteShapesTool.prototype = new BaseTool();

DeleteShapesTool.prototype.execute = async function (args, context) {
    args = args || {};
    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    var canvas = target.canvas;

    var targetIds = [];
    var notFound = [];

    if (Array.isArray(args.shapeIds) && args.shapeIds.length > 0) {
        for (var i = 0; i < args.shapeIds.length; i++) {
            if (args.shapeIds[i]) targetIds.push(args.shapeIds[i]);
        }
    } else if (args.target === "selected") {
        var selected = canvasHelper.getSelectedTargets(canvas);
        if (selected.length === 0) {
            throw new Error("No shapes currently selected on the active canvas. Please select shapes in Pencil or specify shapeIds/query.");
        }
        for (var s = 0; s < selected.length; s++) {
            if (selected[s].id) targetIds.push(selected[s].id);
        }
    } else if (args.query) {
        var qMatches = canvasHelper.findShapesByQuery(canvas.drawingLayer, args.query);
        if (qMatches.totalFound === 0) {
            notFound.push("query:" + JSON.stringify(args.query));
        } else {
            for (var m = 0; m < qMatches.matches.length; m++) {
                targetIds.push(qMatches.matches[m].id);
            }
        }
    } else {
        throw new Error("No shapes specified for delete_shapes. Provide 'shapeIds', 'query' ({ text, label, type }), or target: 'selected'.");
    }

    var deleted = [];

    for (var dIdx = 0; dIdx < targetIds.length; dIdx++) {
        var id = targetIds[dIdx];
        if (!id) continue;

        var svgNode = canvasHelper.findElementById(canvas.drawingLayer, id);
        if (!svgNode) {
            notFound.push(id);
            continue;
        }

        var shape = null;
        if (typeof canvas.createControllerFor === "function") {
            shape = canvas.createControllerFor(svgNode);
        }
        if ((!shape || typeof shape.deleteTarget !== "function") && typeof Shape !== "undefined") {
            try {
                shape = new Shape(canvas, svgNode);
            } catch (err) {
                shape = null;
            }
        }

        if (shape && typeof shape.deleteTarget === "function") {
            shape.deleteTarget();
            deleted.push(id);
        } else if (svgNode.parentNode) {
            svgNode.parentNode.removeChild(svgNode);
            deleted.push(id);
        } else {
            notFound.push(id);
        }
    }

    // Refresh canvas state, clear selection, and capture undo memento
    if (typeof canvas.clearSelection === "function") canvas.clearSelection();
    if (typeof canvas._detachEditors === "function") canvas._detachEditors();
    if (typeof canvas._sayTargetChanged === "function") canvas._sayTargetChanged();
    if (typeof canvas._sayContentModified === "function") canvas._sayContentModified();
    if (typeof canvas._saveMemento === "function") canvas._saveMemento("Delete shapes via MCP");

    // Telemetry: broadcast deleted shapes
    if (AgentFeedback && typeof AgentFeedback.notifyShapesDeleted === "function" && deleted.length > 0) {
        AgentFeedback.notifyShapesDeleted(target.pageId, deleted);
    }

    var resultPayload = {
        pageId: target.pageId,
        deletedCount: deleted.length,
        deleted: deleted,
        notFound: notFound,
        message: "Successfully deleted " + deleted.length + " shape(s)."
    };

    return await attachPreviewIfRequested(args, target, appPane, resultPayload);
};

// =============================================================================
// Tool: insert_shapes
// =============================================================================

function InsertShapesTool() {
    BaseTool.call(
        this,
        "insert_shapes",
        "Appends new shapes or component clusters onto an existing canvas page without clearing existing elements or creating a new tab. All shape properties are completely optional; Pencil automatically applies stencil-defined defaults for omitted properties. External agents should emit minimal payloads to conserve tokens and reduce latency. Supports declarative 'defaults' (type-scoped baseline properties applied across all shapes of that type) and 'styles' (named presets with single-inheritance 'extends' hierarchies applied via 'style': 'styleName' or multi-style array ['base', 'accent']). Elements referencing a style can omit 'type' as it is supplied by the style. Styles and defaults are remembered across subsequent calls for the active document session in memory without file storage, with name collisions handled by overriding existing definitions. Remembered styles and defaults affect only newly inserted shapes. When user-defined 'id' fields are provided on elements, the engine assigns internal unique UUIDs to maintain document integrity, and returns an explicit 'idMap' ({ [providedId]: assignedUUID }) alongside 'shapeIds' in the concise response. Set 'verbose: true' to include full 'shapes' records with 'resolvedFrom' provenance attribution. Use the assigned UUIDs for subsequent calls to update_shapes, delete_shapes, or select_shapes. @group elements can act as automated layout containers by specifying 'layout' ('vertical' | 'horizontal'), 'gap' (spacing in px), 'padding' (inner container margin), and cross-axis 'align' ('start' | 'center' | 'end'). When layout is specified on @group, nested children only need to provide dimensions ('box.w', 'box.h' or properties.box) while sequential canvas positioning is computed automatically without manual coordinate arithmetic. For shapes with ImageData properties (e.g. icon/image shapes with 'url' or 'imageData'), specify collection resources directly in properties using the URI pattern: 'collection://[@collectionId/]path/to/resource' or bare '@collectionId/path/to/resource' (e.g. 'collection://@lucideIcons/search.svg', '@lucideIcons/search.svg', or 'collection://icons/search.svg' within the shape's own collection). Pre-flight validation checks resource existence on disk and delivers Levenshtein fuzzy candidate suggestions on typos. To inspect stencil types, property schemas, and examples, read the shape specification via read_knowledge_base_document({ doc_path: 'shapes_specification.md' }) or discover installed stencils dynamically using get_shape_definition / list_shapes.",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            x: z.number().optional().default(0).describe("Base X offset for inserted elements."),
            y: z.number().optional().default(0).describe("Base Y offset for inserted elements."),
            defaults: z.record(z.record(z.any())).optional().describe("Optional default properties keyed by shape type (e.g. { 'evolus.pencil.generic2026:text': { 'textFont': 'Roboto|normal|normal|13px|none|1.2', 'textColor': '#000000DE' } }). Automatically applies to every shape matching that type at any nesting depth, acting as a type-scoped baseline. Defaults are remembered across calls on the active document in memory, with name collisions handled by overriding existing defaults. Remembered defaults affect only newly inserted shapes."),
            styles: z.record(
                z.object({
                    type: z.string().optional().describe("Stencil shape type identifier (e.g. 'evolus.pencil.generic2026:text'). Required unless inherited via 'extends'."),
                    extends: z.string().optional().describe("Name of parent style to inherit properties from. Cycles and type mismatches across extends chains are strictly rejected."),
                    properties: z.record(z.any()).optional().describe("Key-value dictionary of style properties.")
                })
            ).optional().describe("Optional named style presets dictionary. Each style defines 'type', optional 'extends' parent style name, and 'properties' map. Elements reference styles via 'style': 'styleName' or multi-style array ['base', 'accent']. Styles are remembered across calls on the active document in memory, with name collisions handled by overriding existing styles. Remembered styles affect only newly inserted shapes."),
            elements: z.array(ShapeElementSchema).describe("Array of shape descriptors. Each element defines 'type' (e.g. 'Evolus.Common:Button') or 'style' preset, coordinates ('x', 'y' or 'box'), optional custom 'properties' (omitted properties automatically take stencil defaults), and optional client 'id' mapped in 'idMap'. Refer to shapes_specification.md for minimal payload patterns."),
            verbose: z.boolean().optional().default(false).describe("If true, includes detailed per-shape records (box geometry, type, style, and property provenance telemetry) in the 'shapes' response array. Defaults to false for concise, token-efficient output containing shapeIds and idMap."),
            preview: z.boolean().optional().default(false).describe("If true, automatically generates and returns a multimodal visual preview (PNG) of the updated canvas in the same turn.")
        }
    );
}
InsertShapesTool.prototype = new BaseTool();

InsertShapesTool.prototype.execute = async function (args, context) {
    args = args || {};
    var elements = args.elements || [];
    if (!Array.isArray(elements) || elements.length === 0) {
        throw new Error("No elements provided in 'elements' parameter. Expected an array of shape descriptors.");
    }

    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    canvasHelper.showTargetPage(appPane, target);
    var canvas = target.canvas;

    var controller = (target && target.controller) || canvasHelper.getController(appPane);
    var doc = (controller && controller.doc) || (appPane && appPane.currentDocument) || (target && target.page && target.page.document) || null;

    /*
     * Resolve effective styles and defaults across in-memory document state and call arguments.
     * Stored styles and defaults are remembered across calls on the active document object (in memory only).
     * Any name collisions are handled by overriding existing definitions with newly passed definitions.
     */
    var styleMerge = styleResolver.mergeDocumentStyles(doc, args.defaults, args.styles);
    var effectiveDefaults = styleMerge.effectiveDefaults;
    var effectiveStyles = styleMerge.effectiveStyles;

    /*
     * Pre-flight schema validation and auto-normalization:
     * - Detects reading-schema 'def' and normalizes to 'type' with deprecation notice
     * - Detects top-level 'box' { x, y, w, h } and normalizes to coordinates and properties.box
     * - Normalizes object properties.box to serialized 'w,h' string
     * - Validates coordinate numbers and property microformats
     * - Resolves declarative 4-tier style cascade (stencil -> defaults -> styles -> element overrides)
     * - Rejects unknown stencil definitions with candidate suggestions rather than failing silently
     */
    var validationResult = editingValidator.validateAndNormalizeInsertElements(elements, appPane, {
        defaults: effectiveDefaults,
        styles: effectiveStyles
    });
    if (validationResult.errors.length > 0) {
        throw new Error("Schema validation failed for insert_shapes (" + validationResult.errors.length + " error" + (validationResult.errors.length > 1 ? "s" : "") + "):\n" + validationResult.errors.map(function (e) { return "  - " + e; }).join("\n"));
    }

    /*
     * Attachment objects on Handle properties are applied after every element is
     * inserted, so 'attachTo' may name an element listed later in the call. Targets
     * outside the call must already be on the page and are checked now, before
     * anything is inserted.
     */
    var localIds = {};
    var attachSpecs = [];
    (function collectAttachments(list) {
        list.forEach(function (el) {
            if (el.type === "@group") {
                collectAttachments(el.children || []);
                return;
            }
            if (el.id) localIds[el.id.trim()] = true;
            for (var pk in el.properties || {}) {
                if (connectorHelper.isAttachmentValue(el.properties[pk]) && el._resolvedShapeDef.getProperty(pk)) {
                    attachSpecs.push({ element: el, propName: pk, targetRef: el.properties[pk].attachTo.trim(), outletId: el.properties[pk].outlet });
                }
            }
        });
    })(elements);

    var attachErrors = [];
    var attachLabel = function (s) {
        return "element '" + (s.element.id || s.element.type) + "' property '" + s.propName + "': attachment error - ";
    };
    attachSpecs.forEach(function (s) {
        if (localIds[s.targetRef]) return;
        var r = connectorHelper.resolveAttachmentTarget(canvas, null, s.targetRef, s.outletId);
        if (r.error) attachErrors.push(attachLabel(s) + r.error);
    });
    if (attachErrors.length > 0) {
        throw new Error("Validation failed for insert_shapes (" + attachErrors.length + " error" + (attachErrors.length > 1 ? "s" : "") + "), no shapes were inserted:\n" + attachErrors.map(function (e) { return "  - " + e; }).join("\n"));
    }

    /*
     * Commit verified in-memory styles and defaults to the active document object.
     * Persisted strictly in memory on the doc object without disk / file storage.
     * Remembered across subsequent insert_shapes calls and affect only newly inserted shapes.
     */
    styleResolver.commitDocumentStyles(doc, effectiveDefaults, effectiveStyles);

    var baseX = Number(args.x) || 0;
    var baseY = Number(args.y) || 0;

    /*
     * Automated Layout Computation:
     * Pre-calculates geometric bounding boxes and resolves sequential spatial placement
     * for all @group containers and child shapes before DOM insertion.
     */
    for (var elIdx = 0; elIdx < elements.length; elIdx++) {
        var topElem = elements[elIdx];
        if (!topElem) continue;

        layoutHelper.measureElement(topElem, appPane);

        var topX = baseX + (Number(topElem.x) || 0);
        var topY = baseY + (Number(topElem.y) || 0);
        topElem._layoutX = topX;
        topElem._layoutY = topY;

        if (topElem.type === "@group") {
            layoutHelper.resolveLayoutCoordinates(topElem, topX, topY);
        }
    }

    var insertedShapes = [];
    var idMap = {};

    var insertRecursive = async function (children, curX, curY) {
        var nodes = [];
        if (!Array.isArray(children)) return nodes;
        for (var i = 0; i < children.length; i++) {
            var child = children[i];
            if (!child) continue;

            var targetX = child._layoutX !== undefined ? child._layoutX : (curX + (Number(child.x) || 0));
            var targetY = child._layoutY !== undefined ? child._layoutY : (curY + (Number(child.y) || 0));

            if (child.type === "@group") {
                var memberNodes = await insertRecursive(child.children, targetX, targetY);
                if (child.group) {
                    canvas.selectMultiple(memberNodes);
                    canvas.doGroupImpl_();
                    var group = canvas.currentController;
                    if (child.id) idMap[child.id.trim()] = group.id;
                    insertedShapes.push({ id: group.id, providedId: child.id ? child.id.trim() : undefined, type: "group", members: memberNodes.map(function (n) { return n.id; }) });
                    nodes.push(group.svg);
                } else {
                    nodes.push.apply(nodes, memberNodes);
                }
            } else {
                var shapeDef = child._resolvedShapeDef;

                var valueMap = {};
                if (child.properties && typeof child.properties === "object") {
                    for (var k in child.properties) {
                        if (!child.properties.hasOwnProperty(k)) continue;
                        var pdef = shapeDef.getProperty ? shapeDef.getProperty(k) : null;
                        if (!pdef || !pdef.type) continue;

                        var valLiteral = child.properties[k];
                        if (connectorHelper.isAttachmentValue(valLiteral)) continue;
                        var val = pdef.type.fromString ? pdef.type.fromString(String(valLiteral)) : valLiteral;

                        if (pdef.type.performIntialProcessing) {
                            let newVal = pdef.type.performIntialProcessing(val, shapeDef);
                            if (newVal) val = newVal;
                        }

                        valueMap[k] = { initialValue: val };
                    }
                }

                canvas.insertShapeImpl_(shapeDef, null, valueMap);

                var targetSvg = (canvas.currentController && canvas.currentController.svg);
                nodes.push(targetSvg);
                if (targetSvg) {
                    if (typeof Svg !== "undefined" && typeof Svg.ensureCTM === "function") {
                        Svg.ensureCTM(targetSvg, { a: 1, b: 0, c: 0, d: 1, e: targetX, f: targetY });
                    } else {
                        targetSvg.setAttribute("transform", "matrix(1,0,0,1," + targetX + "," + targetY + ")");
                    }
                }

                var assignedId = canvas.currentController ? canvas.currentController.id : null;
                if (assignedId) {
                    child._assignedId = assignedId;
                    /*
                     * Explicit ID Mapping:
                     * Maintain Pencil engine's native unique UUID generation on canvas shapes,
                     * but map client-provided element IDs to the assigned engine UUIDs so callers
                     * can immediately target shapes in subsequent calls without querying the DOM.
                     */
                    if (child.id && typeof child.id === "string" && child.id.trim().length > 0) {
                        idMap[child.id.trim()] = assignedId;
                    }

                    var resolvedWidth = child.box ? child.box.w : (child._measuredBox ? child._measuredBox.w : undefined);
                    var resolvedHeight = child.box ? child.box.h : (child._measuredBox ? child._measuredBox.h : undefined);

                    var shapeRecord = {
                        id: assignedId,
                        providedId: (child.id && typeof child.id === "string" && child.id.trim().length > 0) ? child.id.trim() : undefined,
                        type: child.type,
                        box: {
                            x: targetX,
                            y: targetY,
                            w: resolvedWidth,
                            h: resolvedHeight
                        }
                    };
                    if (child.style) {
                        shapeRecord.style = child.style;
                    }
                    if (child._resolvedFrom && Object.keys(child._resolvedFrom).length > 0) {
                        shapeRecord.resolvedFrom = child._resolvedFrom;
                    }
                    insertedShapes.push(shapeRecord);
                }
            }
        }
        return nodes;
    };

    await insertRecursive(elements, baseX, baseY);

    /*
     * Outlet ids of shapes created by this call can only be checked now. On failure the
     * inserted shapes are removed again (no undo memento has been saved yet), so the
     * call either applies completely or not at all.
     */
    var attached = [];
    if (attachSpecs.length > 0) {
        var attachRequests = [];
        attachSpecs.forEach(function (s) {
            var connectorNode = canvasHelper.findElementById(canvas.drawingLayer, s.element._assignedId);
            var targetId = idMap[s.targetRef] || s.targetRef;
            var r = connectorHelper.resolveAttachmentTarget(canvas, connectorNode, targetId, s.outletId, s.targetRef);
            if (r.error) {
                attachErrors.push(attachLabel(s) + r.error);
                return;
            }
            attachRequests.push({ connector: canvas.createControllerFor(connectorNode), shapeId: s.element._assignedId, propName: s.propName, targetNode: r.node, outletId: s.outletId });
        });
        if (attachErrors.length > 0) {
            insertedShapes.forEach(function (rec) {
                canvas.createControllerFor(canvasHelper.findElementById(canvas.drawingLayer, rec.id)).deleteTarget();
            });
            if (typeof canvas.selectNone === "function") canvas.selectNone();
            throw new Error("Validation failed for insert_shapes (" + attachErrors.length + " error" + (attachErrors.length > 1 ? "s" : "") + "), no shapes were inserted:\n" + attachErrors.map(function (e) { return "  - " + e; }).join("\n"));
        }
        var attachedOutlets = connectorHelper.storeAttachments(canvas, attachRequests);
        connectorHelper.rerouteConnections(canvas, attachRequests.map(function (r) { return r.connector; }));
        attached = attachRequests.map(function (r, idx) {
            return { shapeId: r.shapeId, handle: r.propName, attachTo: r.targetNode.id, outlet: attachedOutlets[idx] };
        });
    }

    // Refresh canvas editors and capture undo memento
    if (typeof canvas.invalidateEditors === "function") canvas.invalidateEditors();
    if (typeof canvas.selectNone === "function") canvas.selectNone();
    if (typeof canvas._sayTargetChanged === "function") canvas._sayTargetChanged();
    if (typeof canvas._sayContentModified === "function") canvas._sayContentModified();
    if (typeof canvas._saveMemento === "function") canvas._saveMemento("Insert shapes via MCP");

    // Telemetry: broadcast inserted shapes
    if (AgentFeedback && typeof AgentFeedback.notifyShapesInserted === "function" && insertedShapes.length > 0) {
        AgentFeedback.notifyShapesInserted(target.pageId, insertedShapes);
    }

    /*
     * Response Verbosity & Token Conservation:
     * By default (verbose: false), return a compact, high-signal response containing
     * core execution status ('pageId', 'insertedCount', 'shapeIds', 'idMap', 'message').
     * Heavy per-shape geometry ('box') and multi-tier style provenance telemetry
     * ('resolvedFrom') are opt-in via 'verbose: true' to avoid saturating LLM context
     * windows during iterative prototyping turns. Redundant duplicate aliases
     * ('insertedShapes') are eliminated.
     */
    var shapeIds = insertedShapes.map(function (s) { return s.id; });

    var resultPayload = {
        pageId: target.pageId,
        insertedCount: insertedShapes.length,
        shapeIds: shapeIds,
        idMap: idMap,
        attached: attached.length > 0 ? attached : undefined,
        message: "Successfully inserted " + insertedShapes.length + " shape(s) onto canvas."
    };

    if (args.verbose) {
        resultPayload.shapes = insertedShapes;
    }

    if (validationResult.warnings && validationResult.warnings.length > 0) {
        resultPayload.warnings = validationResult.warnings;
    }

    return await attachPreviewIfRequested(args, target, appPane, resultPayload);
};

// =============================================================================
// Tool: select_shapes
// =============================================================================

function SelectShapesTool() {
    BaseTool.call(
        this,
        "select_shapes",
        "Focuses and highlights specified shapes on the active desktop canvas window for collaborative agent-user interaction.",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            shapeIds: z.array(z.string()).describe("Shape IDs to select on canvas. Provide empty array [] to deselect all.")
        }
    );
}
SelectShapesTool.prototype = new BaseTool();

SelectShapesTool.prototype.execute = async function (args, context) {
    args = args || {};
    var shapeIds = args.shapeIds || [];

    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);

    // If page is not the currently active view in the desktop window, activate it
    var controller = canvasHelper.getController(appPane);
    if (controller && controller.activePage !== target.page && typeof appPane.activatePage === "function") {
        appPane.activatePage(target.page);
    }

    var canvas = target.canvas;

    if (shapeIds.length === 0) {
        if (typeof canvas.selectNone === "function") {
            canvas.selectNone();
        }
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        pageId: target.pageId,
                        selectedCount: 0,
                        selected: [],
                        message: "Deselected all shapes on canvas."
                    }, null, 2)
                }
            ]
        };
    }

    var foundSvgs = [];
    var foundIds = [];
    var notFoundIds = [];

    for (var i = 0; i < shapeIds.length; i++) {
        var id = shapeIds[i];
        if (!id) continue;
        var svgNode = canvasHelper.findElementById(canvas.drawingLayer, id);
        if (svgNode) {
            foundSvgs.push(svgNode);
            foundIds.push(id);
        } else {
            notFoundIds.push(id);
        }
    }

    if (foundSvgs.length === 0) {
        if (typeof canvas.selectNone === "function") canvas.selectNone();
        return {
            content: [
                {
                    type: "text",
                    text: JSON.stringify({
                        pageId: target.pageId,
                        selectedCount: 0,
                        selected: [],
                        notFound: notFoundIds,
                        message: "None of the specified shape IDs were found on canvas."
                    }, null, 2)
                }
            ]
        };
    }

    if (foundSvgs.length === 1 && typeof canvas.selectShape === "function") {
        canvas.selectShape(foundSvgs[0]);
    } else if (typeof canvas.selectMultiple === "function") {
        canvas.selectMultiple(foundSvgs);
    }

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    pageId: target.pageId,
                    selectedCount: foundIds.length,
                    selected: foundIds,
                    notFound: notFoundIds,
                    message: "Successfully selected " + foundIds.length + " shape(s) on canvas."
                }, null, 2)
            }
        ]
    };
};



// =============================================================================
// Tool: find_shapes_in_canvas (Alias: find_shapes)
// =============================================================================

function FindShapesInCanvasTool(toolName) {
    BaseTool.call(
        this,
        toolName || "find_shapes_in_canvas",
        "Queries and inspects shapes placed on the active or specified canvas page by criteria (type, text substring, region bounding box, or IDs) without dumping the full page DOM.",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            type: z.string().optional().describe("Stencil shape type identifier or element type (e.g. 'button2', 'RoundedRect', 'Evolus.Common:RoundedRect', 'shape', 'group')."),
            text: z.string().optional().describe("Case-insensitive text substring to match against shape text, label, or content properties."),
            inRegion: z.union([
                z.array(z.number()),
                z.object({
                    x: z.number().describe("X coordinate of bounding box."),
                    y: z.number().describe("Y coordinate of bounding box."),
                    w: z.number().describe("Width of bounding box."),
                    h: z.number().describe("Height of bounding box.")
                })
            ]).optional().describe("Spatial bounding box filter {x, y, w, h} or [x, y, w, h] to find shapes overlapping this canvas region."),
            ids: z.array(z.string()).optional().describe("List of specific shape engine UUIDs to find."),
            includeProperties: z.boolean().optional().default(true).describe("Whether to include the full properties dictionary in the returned shape records (defaults to true)."),
            includeOutlets: z.boolean().optional().default(false).describe("If true, each shape record lists its connector outlets as [{ id, x, y }] in page coordinates. Use the ids as 'outlet' when attaching a connector handle with { attachTo, outlet } in insert_shapes or update_shapes.")
        }
    );
}
FindShapesInCanvasTool.prototype = new BaseTool();

/*
 * Evaluates whether a shape record satisfies all provided filter criteria.
 * Supports type suffixes, substring text matching across all properties, and
 * 2D bounding box intersection tests.
 */
FindShapesInCanvasTool.prototype._matchesCriteria = function (shape, args) {
    if (!shape) return false;

    // 1. Filter by specific IDs
    if (Array.isArray(args.ids) && args.ids.length > 0) {
        if (args.ids.indexOf(shape.id) === -1) {
            return false;
        }
    }

    // 2. Filter by type / def
    if (args.type) {
        var queryType = String(args.type).trim().toLowerCase();
        var shapeType = String(shape.type || "").toLowerCase();
        var shapeDef = String(shape.def || "").toLowerCase();

        var matchesType = (shapeType === queryType) ||
                          (shapeDef === queryType) ||
                          (shapeDef.endsWith(":" + queryType)) ||
                          (shapeDef.indexOf(queryType) !== -1);
        if (!matchesType) return false;
    }

    // 3. Filter by text substring
    if (args.text) {
        var queryText = String(args.text).trim().toLowerCase();
        var matchedText = false;

        if (shape.text && String(shape.text).toLowerCase().indexOf(queryText) !== -1) {
            matchedText = true;
        } else if (shape.properties && typeof shape.properties === "object") {
            for (var propKey in shape.properties) {
                if (!shape.properties.hasOwnProperty(propKey)) continue;
                var val = shape.properties[propKey];
                if (val !== undefined && val !== null && String(val).toLowerCase().indexOf(queryText) !== -1) {
                    matchedText = true;
                    break;
                }
            }
        }

        if (!matchedText) return false;
    }

    // 4. Filter by region bounding box overlap
    if (args.inRegion) {
        var rx = 0, ry = 0, rw = 0, rh = 0;
        if (Array.isArray(args.inRegion)) {
            rx = Number(args.inRegion[0]) || 0;
            ry = Number(args.inRegion[1]) || 0;
            rw = Number(args.inRegion[2]) || 0;
            rh = Number(args.inRegion[3]) || 0;
        } else if (typeof args.inRegion === "object") {
            rx = Number(args.inRegion.x) || 0;
            ry = Number(args.inRegion.y) || 0;
            rw = Number(args.inRegion.w) || 0;
            rh = Number(args.inRegion.h) || 0;
        }

        var sx = Number(shape.box ? shape.box.x : shape.x) || 0;
        var sy = Number(shape.box ? shape.box.y : shape.y) || 0;
        var sw = Number(shape.box ? shape.box.w : shape.w) || 0;
        var sh = Number(shape.box ? shape.box.h : shape.h) || 0;

        var intersects = (sx <= rx + rw) && (sx + sw >= rx) && (sy <= ry + rh) && (sy + sh >= ry);
        if (!intersects) return false;
    }

    return true;
};

FindShapesInCanvasTool.prototype.execute = async function (args, context) {
    args = args || {};
    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    var canvas = target.canvas;
    var targetPage = target.page;

    var allShapes = canvasHelper.extractPageShapes(targetPage, canvas);
    var matchedShapes = [];

    /*
     * Default includeProperties to true so callers receive full property dictionaries
     * (e.g. text0, fillColor, strokeColor) for downstream update_shapes construction
     * without needing a separate full-page DOM dump.
     */
    var includeProps = (args.includeProperties !== false);

    for (var i = 0; i < allShapes.length; i++) {
        var s = allShapes[i];
        if (this._matchesCriteria(s, args)) {
            var item = {
                id: s.id,
                type: s.type,
                def: s.def,
                box: s.box,
                x: s.x,
                y: s.y,
                w: s.w,
                h: s.h
            };
            if (s.text) {
                item.text = s.text;
            }
            if (s.linkTargetPageId) {
                item.linkTargetPageId = s.linkTargetPageId;
                item.linkTargetPageName = s.linkTargetPageName;
            }
            if (s.attachments) {
                item.attachments = s.attachments;
            }
            if (args.includeOutlets && s.type === "shape") {
                item.outlets = connectorHelper.listOutlets(canvas, canvasHelper.findElementById(canvas.drawingLayer, s.id));
            }
            if (includeProps) {
                item.properties = s.properties || {};
            }
            matchedShapes.push(item);
        }
    }

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify({
                    pageId: target.pageId,
                    totalFound: matchedShapes.length,
                    shapes: matchedShapes
                }, null, 2)
            }
        ]
    };
};

function FindShapesTool() {
    FindShapesInCanvasTool.call(this, "find_shapes");
}
FindShapesTool.prototype = Object.create(FindShapesInCanvasTool.prototype);
FindShapesTool.prototype.constructor = FindShapesTool;

// =============================================================================
// Tool: align_shapes
// =============================================================================

function AlignShapesTool() {
    BaseTool.call(
        this,
        "align_shapes",
        "Aligns a selection of shapes along a specified boundary (left, center-horizontal, right, top, center-vertical, bottom) on the active or specified canvas page. If referenceShapeId is provided, all other shapes are aligned relative to that reference shape; otherwise shapes are aligned relative to their collective bounding box boundary.",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            shapeIds: z.array(z.string()).min(1).describe("List of shape engine UUIDs to align. Must specify at least 2 shapes unless referenceShapeId is provided."),
            mode: z.enum([
                "left",
                "center-horizontal",
                "center",
                "right",
                "top",
                "center-vertical",
                "middle",
                "bottom"
            ]).describe("Alignment axis and anchor mode: 'left', 'center-horizontal' (or 'center'), 'right', 'top', 'center-vertical' (or 'middle'), 'bottom'."),
            referenceShapeId: z.string().optional().describe("Optional reference shape ID to align all other shapes against. If omitted, shapes align to their collective bounding box boundary."),
            preview: z.boolean().optional().default(false).describe("If true, automatically generates and returns a multimodal visual preview (PNG) of the updated canvas in the same turn.")
        }
    );
}
AlignShapesTool.prototype = new BaseTool();

AlignShapesTool.prototype.execute = async function (args, context) {
    args = args || {};
    var shapeIds = args.shapeIds || [];
    var mode = args.mode;
    var refId = args.referenceShapeId;

    if (!refId && shapeIds.length < 2) {
        throw new Error("At least 2 shapes must be specified in 'shapeIds' when 'referenceShapeId' is omitted.");
    }

    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    canvasHelper.showTargetPage(appPane, target);
    var canvas = target.canvas;

    var resolution = canvasHelper.resolveTargetsForShapeIds(canvas, shapeIds);
    var targets = resolution.targets;

    if (targets.length === 0) {
        throw new Error("None of the specified shapes were found on the canvas: " + resolution.notFound.join(", "));
    }

    /*
     * When a referenceShapeId is provided, alignment anchors to the geometry of that
     * specific reference target, leaving the reference shape unmoved and translating
     * all other targets by the computed differential along the chosen axis via target.moveBy.
     */
    if (refId) {
        var refTarget = null;
        for (var i = 0; i < targets.length; i++) {
            if (targets[i].id === refId) {
                refTarget = targets[i];
                break;
            }
        }
        if (!refTarget) {
            var refRes = canvasHelper.resolveTargetsForShapeIds(canvas, [refId]);
            if (refRes.targets.length > 0) {
                refTarget = refRes.targets[0];
            }
        }

        if (!refTarget) {
            throw new Error("Reference shape '" + refId + "' was not found on the canvas.");
        }

        var refRect = refTarget.getBoundingRect();

        for (var j = 0; j < targets.length; j++) {
            var t = targets[j];
            if (t.id === refId) continue;

            var curRect = t.getBoundingRect();
            var dx = 0;
            var dy = 0;

            switch (mode) {
                case "left":
                    dx = Math.round(refRect.x - curRect.x);
                    break;
                case "center-horizontal":
                case "center":
                    dx = Math.round((refRect.x + refRect.width / 2) - (curRect.x + curRect.width / 2));
                    break;
                case "right":
                    dx = Math.round((refRect.x + refRect.width) - (curRect.x + curRect.width));
                    break;
                case "top":
                    dy = Math.round(refRect.y - curRect.y);
                    break;
                case "center-vertical":
                case "middle":
                    dy = Math.round((refRect.y + refRect.height / 2) - (curRect.y + curRect.height / 2));
                    break;
                case "bottom":
                    dy = Math.round((refRect.y + refRect.height) - (curRect.y + curRect.height));
                    break;
            }

            t.moveBy(dx, dy, true);
        }
    } else {
        /*
         * When referenceShapeId is omitted, align shapes relative to their common
         * bounding box span using native TargetSet alignment methods.
         */
        var targetSet = new TargetSet(canvas, targets);

        switch (mode) {
            case "left":
                targetSet.alignLeft();
                break;
            case "center-horizontal":
            case "center":
                targetSet.alignCenter();
                break;
            case "right":
                targetSet.alignRight();
                break;
            case "top":
                targetSet.alignTop();
                break;
            case "center-vertical":
            case "middle":
                targetSet.alignMiddle();
                break;
            case "bottom":
                targetSet.alignBottom();
                break;
        }
    }

    connectorHelper.rerouteConnections(canvas, targets);

    if (typeof canvas.invalidateEditors === "function") canvas.invalidateEditors();
    if (typeof canvas._sayTargetChanged === "function") canvas._sayTargetChanged();
    if (typeof canvas._sayContentModified === "function") canvas._sayContentModified();
    if (typeof canvas._saveMemento === "function") canvas._saveMemento("Align shapes (" + mode + ") via MCP");

    var resultPayload = {
        pageId: target.pageId,
        mode: mode,
        alignedCount: targets.length,
        referenceShapeId: refId || null,
        shapeIds: targets.map(function (t) { return t.id; }),
        notFound: resolution.notFound
    };

    return await attachPreviewIfRequested(args, target, appPane, resultPayload);
};

// =============================================================================
// Tool: distribute_shapes
// =============================================================================

function DistributeShapesTool() {
    BaseTool.call(
        this,
        "distribute_shapes",
        "Distributes shapes evenly along an axis (horizontal or vertical) on the active or specified canvas page. When spacing is omitted, shapes are distributed evenly across the outer bounding span. When spacing is provided, shapes are spaced sequentially from first to last using the specified pixel gap.",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            shapeIds: z.array(z.string()).min(2).describe("List of at least two shape engine UUIDs to distribute."),
            axis: z.enum(["horizontal", "vertical"]).describe("Distribution direction: 'horizontal' (along X axis) or 'vertical' (along Y axis)."),
            spacing: z.number().optional().describe("Optional fixed pixel gap between adjacent shapes. If omitted, shapes are distributed evenly across the outer bounding span."),
            preview: z.boolean().optional().default(false).describe("If true, automatically generates and returns a multimodal visual preview (PNG) of the updated canvas in the same turn.")
        }
    );
}
DistributeShapesTool.prototype = new BaseTool();

DistributeShapesTool.prototype.execute = async function (args, context) {
    args = args || {};
    var shapeIds = args.shapeIds || [];
    var axis = args.axis;
    var spacing = args.spacing;

    if (shapeIds.length < 2) {
        throw new Error("At least 2 shapes must be specified in 'shapeIds' to distribute.");
    }

    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    canvasHelper.showTargetPage(appPane, target);
    var canvas = target.canvas;

    var resolution = canvasHelper.resolveTargetsForShapeIds(canvas, shapeIds);
    var targets = resolution.targets;

    if (targets.length < 2) {
        throw new Error("At least 2 valid shapes on the canvas are required for distribution; found " + targets.length + ".");
    }

    /*
     * If explicit spacing is omitted, distribute shapes evenly across the bounding span
     * using native TargetSet makeSameHorizontalSpace / makeSameVerticalSpace methods.
     */
    if (spacing === undefined || spacing === null) {
        var targetSet = new TargetSet(canvas, targets);

        if (axis === "horizontal") {
            targetSet.makeSameHorizontalSpace();
        } else if (axis === "vertical") {
            targetSet.makeSameVerticalSpace();
        }
    } else {
        /*
         * Sequential gap spacing: sorts shapes along the axis, pins the first shape in place,
         * and spaces all subsequent shapes consecutively with the requested pixel spacing via target.moveBy.
         */
        var pixelGap = Number(spacing);
        if (axis === "horizontal") {
            targets.sort(function (a, b) {
                return a.getBoundingRect().x - b.getBoundingRect().x;
            });
            for (var h = 1; h < targets.length; h++) {
                var prevRect = targets[h - 1].getBoundingRect();
                var thisRect = targets[h].getBoundingRect();
                var targetX = prevRect.x + prevRect.width + pixelGap;
                var dx = Math.round(targetX - thisRect.x);
                targets[h].moveBy(dx, 0, true);
            }
        } else {
            targets.sort(function (a, b) {
                return a.getBoundingRect().y - b.getBoundingRect().y;
            });
            for (var v = 1; v < targets.length; v++) {
                var prevVRect = targets[v - 1].getBoundingRect();
                var thisVRect = targets[v].getBoundingRect();
                var targetY = prevVRect.y + prevVRect.height + pixelGap;
                var dy = Math.round(targetY - thisVRect.y);
                targets[v].moveBy(0, dy, true);
            }
        }
    }

    connectorHelper.rerouteConnections(canvas, targets);

    if (typeof canvas.invalidateEditors === "function") canvas.invalidateEditors();
    if (typeof canvas._sayTargetChanged === "function") canvas._sayTargetChanged();
    if (typeof canvas._sayContentModified === "function") canvas._sayContentModified();
    if (typeof canvas._saveMemento === "function") canvas._saveMemento("Distribute shapes (" + axis + ") via MCP");

    var resultPayload = {
        pageId: target.pageId,
        axis: axis,
        distributedCount: targets.length,
        spacing: spacing !== undefined ? spacing : "even",
        shapeIds: targets.map(function (t) { return t.id; }),
        notFound: resolution.notFound
    };

    return await attachPreviewIfRequested(args, target, appPane, resultPayload);
};

// =============================================================================
// Tool: move_shapes
// =============================================================================

function MoveShapesTool() {
    BaseTool.call(
        this,
        "move_shapes",
        "Translates one or more shapes on the active or specified canvas page by relative offsets (dx, dy) without requiring callers to compute absolute coordinates. Uses native target controller moveBy and TargetSet grouping.",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            shapeIds: z.array(z.string()).min(1).describe("List of shape engine UUIDs to translate."),
            dx: z.number().describe("Horizontal relative translation offset in pixels."),
            dy: z.number().describe("Vertical relative translation offset in pixels."),
            preview: z.boolean().optional().default(false).describe("If true, automatically generates and returns a multimodal visual preview (PNG) of the updated canvas in the same turn.")
        }
    );
}
MoveShapesTool.prototype = new BaseTool();

MoveShapesTool.prototype.execute = async function (args, context) {
    args = args || {};
    var shapeIds = args.shapeIds || [];
    var dx = Number(args.dx) || 0;
    var dy = Number(args.dy) || 0;

    var appPane = canvasHelper.getApplicationPane();
    var pageTarget = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    canvasHelper.showTargetPage(appPane, pageTarget);
    var canvas = pageTarget.canvas;

    var resolution = canvasHelper.resolveTargetsForShapeIds(canvas, shapeIds);
    var targets = resolution.targets;

    if (targets.length === 0) {
        throw new Error("None of the specified shapes were found on the canvas: " + resolution.notFound.join(", "));
    }

    /*
     * Dispatches relative translation directly against the target: a single target
     * or a TargetSet if multiple shapes are specified.
     */
    var moveTarget = targets.length > 1 ? new TargetSet(canvas, targets) : targets[0];
    moveTarget.moveBy(dx, dy, true);
    connectorHelper.rerouteConnections(canvas, targets);

    if (typeof canvas.invalidateEditors === "function") canvas.invalidateEditors();
    if (typeof canvas._sayTargetChanged === "function") canvas._sayTargetChanged();
    if (typeof canvas._sayContentModified === "function") canvas._sayContentModified();
    if (typeof canvas._saveMemento === "function") canvas._saveMemento("Move shapes via MCP");

    var resultPayload = {
        pageId: pageTarget.pageId,
        dx: dx,
        dy: dy,
        movedCount: targets.length,
        shapeIds: targets.map(function (t) { return t.id; }),
        notFound: resolution.notFound
    };

    return await attachPreviewIfRequested(args, pageTarget, appPane, resultPayload);
};

// =============================================================================
// Tool: shift_layout
// =============================================================================

function ShiftLayoutTool() {
    BaseTool.call(
        this,
        "shift_layout",
        "Reflows canvas layout by shifting all shapes whose coordinate along an axis (x or y) is greater than or equal to a specified threshold by delta pixels. Seamlessly inserts space for new sections or closes gaps when sections are removed.",
        {
            pageId: z.string().optional().describe("Target page ID. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            axis: z.enum(["x", "y"]).describe("Spatial reflow axis: 'x' (horizontal shift) or 'y' (vertical shift)."),
            threshold: z.number().describe("Boundary coordinate along the axis: all shapes with coordinate >= threshold will be shifted."),
            delta: z.number().describe("Pixel offset to shift matching shapes by (positive opens space, negative closes gaps)."),
            preview: z.boolean().optional().default(false).describe("If true, automatically generates and returns a multimodal visual preview (PNG) of the updated canvas in the same turn.")
        }
    );
}
ShiftLayoutTool.prototype = new BaseTool();

ShiftLayoutTool.prototype.execute = async function (args, context) {
    args = args || {};
    var axis = args.axis;
    var threshold = Number(args.threshold);
    var delta = Number(args.delta);

    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    canvasHelper.showTargetPage(appPane, target);
    var canvas = target.canvas;

    /*
     * Query top-level elements directly within canvas.drawingLayer to avoid double-translating
     * child shapes that reside inside grouped containers (<g p:type="Group">).
     */
    var childNodes = canvas.drawingLayer ? (canvas.drawingLayer.childNodes || canvas.drawingLayer.children || []) : [];
    var affectedTargets = [];

    for (var i = 0; i < childNodes.length; i++) {
        var node = childNodes[i];
        if (node.nodeType !== 1) continue;

        var controller = null;
        if (typeof canvas.createControllerFor === "function") {
            controller = canvas.createControllerFor(node);
        }
        if ((!controller || (typeof Null !== "undefined" && controller instanceof Null)) && typeof Shape !== "undefined") {
            try {
                controller = new Shape(canvas, node);
            } catch (err) {
                controller = null;
            }
        }

        if (!controller || (typeof Null !== "undefined" && controller instanceof Null) || !controller.id) {
            continue;
        }

        var rect = controller.getBoundingRect();
        var coord = (axis === "x") ? rect.x : rect.y;

        if (coord >= threshold) {
            affectedTargets.push(controller);
        }
    }

    if (affectedTargets.length > 0) {
        var dx = (axis === "x") ? delta : 0;
        var dy = (axis === "y") ? delta : 0;

        /*
         * Execute the reflow translation directly on the target (single target or TargetSet).
         */
        var shiftTarget = affectedTargets.length > 1 ? new TargetSet(canvas, affectedTargets) : affectedTargets[0];
        shiftTarget.moveBy(dx, dy, true);
        connectorHelper.rerouteConnections(canvas, affectedTargets);

        if (typeof canvas.invalidateEditors === "function") canvas.invalidateEditors();
        if (typeof canvas._sayTargetChanged === "function") canvas._sayTargetChanged();
        if (typeof canvas._sayContentModified === "function") canvas._sayContentModified();
        if (typeof canvas._saveMemento === "function") canvas._saveMemento("Shift layout (" + axis + ") via MCP");
    }

    var resultPayload = {
        pageId: target.pageId,
        axis: axis,
        threshold: threshold,
        delta: delta,
        shiftedCount: affectedTargets.length,
        shiftedShapeIds: affectedTargets.map(function (t) { return t.id; })
    };

    return await attachPreviewIfRequested(args, target, appPane, resultPayload);
};

// =============================================================================
// Tool: update_shape_links
// =============================================================================

function UpdateShapeLinksTool() {
    BaseTool.call(
        this,
        "update_shape_links",
        "Sets or removes the page link on shapes and groups, the same as the desktop 'Link To' menu. In Pencil's HTML export a linked shape becomes a clickable area that opens the target page, which turns a multi-page design into a click-through prototype. Each entry targets one shape by 'shapeId' or by 'query' (must match exactly one shape) and names the target page by 'targetPageId' or 'targetPageName'; 'targetPageId: null' removes the link. A shape cannot link to the page it is on. All entries are validated before anything changes, so a call either applies every entry or none. get_page_content and find_shapes_in_canvas report current links as 'linkTargetPageId' and 'linkTargetPageName'.",
        {
            pageId: z.string().optional().describe("Page holding the shapes. Defaults to active page."),
            pageIndex: z.number().int().optional().describe("0-based page index. Optional alternative to pageId."),
            links: z.array(
                z.object({
                    shapeId: z.string().optional().describe("Engine UUID of the shape or group to link."),
                    query: z.object({
                        text: z.string().optional().describe("Substring to match in shape text, label, or content properties."),
                        label: z.string().optional().describe("Substring to match in shape label property."),
                        type: z.string().optional().describe("Stencil type identifier or suffix (e.g. 'Button').")
                    }).optional().describe("Semantic query resolving exactly one shape. Alternative to shapeId."),
                    targetPageId: z.string().nullable().optional().describe("ID of the page to link to, or null to remove the shape's link."),
                    targetPageName: z.string().optional().describe("Exact name of the page to link to. Alternative to targetPageId; rejected when several pages share the name.")
                })
            ).min(1).describe("Link changes to apply.")
        }
    );
}
UpdateShapeLinksTool.prototype = new BaseTool();

function describeDocumentPages(doc) {
    return doc.pages.map(function (p) { return p.id + " ('" + p.name + "')"; }).join(", ");
}

function linkChangeStatus(previousPageId, nextPageId) {
    if (previousPageId === nextPageId) return "unchanged";
    if (!nextPageId) return "unlinked";
    return previousPageId ? "relinked" : "linked";
}

UpdateShapeLinksTool.prototype._resolveSource = function (canvas, entry) {
    if (entry.shapeId && entry.query) {
        throw new Error("specify either shapeId or query, not both.");
    }
    var shapeId = entry.shapeId;
    if (entry.query) {
        var qResult = canvasHelper.findTargetShapeByQuery(canvas.drawingLayer, entry.query);
        if (qResult.ambiguous) {
            var candidateIds = qResult.matches.map(function (m) { return m.id; }).join(", ");
            throw new Error("query " + JSON.stringify(entry.query) + " matched " + qResult.totalFound + " shapes (" + candidateIds + "). Use shapeId or a narrower query.");
        }
        if (!qResult.shape) {
            throw new Error("query " + JSON.stringify(entry.query) + " matched no shape.");
        }
        shapeId = qResult.shape.id;
    }
    if (!shapeId) {
        throw new Error("shapeId or query is required.");
    }

    var node = canvasHelper.findElementById(canvas.drawingLayer, shapeId);
    if (!node) {
        throw new Error("shape '" + shapeId + "' not found on this page.");
    }
    var controller = canvas.createControllerFor(node);
    if (!(controller instanceof Shape || controller instanceof Group)) {
        throw new Error("'" + shapeId + "' is not a shape or group.");
    }
    return controller;
};

UpdateShapeLinksTool.prototype._resolveTargetPage = function (controller, sourcePage, entry) {
    var hasId = entry.targetPageId !== undefined;
    var hasName = entry.targetPageName !== undefined;
    if (hasId && hasName) {
        throw new Error("specify either targetPageId or targetPageName, not both.");
    }
    if (!hasId && !hasName) {
        throw new Error("targetPageId, targetPageName, or targetPageId: null (to remove the link) is required.");
    }
    if (entry.targetPageId === null) return null;

    var page = null;
    if (hasId) {
        page = controller.findPageById(entry.targetPageId);
        if (!page) {
            throw new Error("page '" + entry.targetPageId + "' not found. Available pages: " + describeDocumentPages(controller.doc) + ".");
        }
    } else {
        var named = controller.doc.pages.filter(function (p) { return p.name === entry.targetPageName; });
        if (named.length === 0) {
            throw new Error("no page named '" + entry.targetPageName + "'. Available pages: " + describeDocumentPages(controller.doc) + ".");
        }
        if (named.length > 1) {
            throw new Error(named.length + " pages are named '" + entry.targetPageName + "' (" + named.map(function (p) { return p.id; }).join(", ") + "). Use targetPageId.");
        }
        page = named[0];
    }

    if (page === sourcePage) {
        throw new Error("a shape cannot link to the page it is on ('" + page.name + "').");
    }
    return page;
};

UpdateShapeLinksTool.prototype.execute = async function (args, context) {
    var appPane = canvasHelper.getApplicationPane();
    var target = canvasHelper.resolveTargetPageAndCanvas(appPane, args.pageId, args.pageIndex);
    var canvas = target.canvas;

    var plan = [];
    var errors = [];
    for (var i = 0; i < args.links.length; i++) {
        try {
            plan.push({
                shape: this._resolveSource(canvas, args.links[i]),
                page: this._resolveTargetPage(target.controller, target.page, args.links[i])
            });
        } catch (err) {
            errors.push("links[" + i + "]: " + err.message);
        }
    }
    if (errors.length > 0) {
        throw new Error("update_shape_links rejected, no links were changed (" + errors.length + " error" + (errors.length > 1 ? "s" : "") + "):\n" + errors.map(function (e) { return "  - " + e; }).join("\n"));
    }

    var results = plan.map(function (item) {
        var previousPageId = item.shape.getMetadata("RelatedPage") || null;
        var nextPageId = item.page ? item.page.id : null;
        var status = linkChangeStatus(previousPageId, nextPageId);
        /*
         * Unlinking writes "" rather than removing the attribute, matching the desktop
         * "Link To > Nothing" menu item; both the exporter and readPageLink treat "" as no link.
         */
        if (status !== "unchanged") {
            item.shape.setMetadata("RelatedPage", nextPageId || "");
        }
        return {
            shapeId: item.shape.id,
            status: status,
            targetPageId: nextPageId,
            targetPageName: item.page ? item.page.name : null,
            previousTargetPageId: previousPageId
        };
    });

    var changed = results.filter(function (r) { return r.status !== "unchanged"; });
    if (changed.length > 0) {
        canvas._sayContentModified();
        canvas._saveMemento("Update shape links via MCP");
        AgentFeedback.notifyShapesUpdated(target.pageId, changed.map(function (r) { return { id: r.shapeId }; }));
    }

    var resultPayload = {
        pageId: target.pageId,
        updatedCount: changed.length,
        links: results,
        message: changed.length + " of " + results.length + " link change(s) applied on page '" + target.page.name + "'."
    };

    return {
        content: [
            {
                type: "text",
                text: JSON.stringify(resultPayload, null, 2)
            }
        ]
    };
};

module.exports = {
    UpdateShapesTool: UpdateShapesTool,
    DeleteShapesTool: DeleteShapesTool,
    InsertShapesTool: InsertShapesTool,
    SelectShapesTool: SelectShapesTool,
    FindShapesInCanvasTool: FindShapesInCanvasTool,
    FindShapesTool: FindShapesTool,
    AlignShapesTool: AlignShapesTool,
    DistributeShapesTool: DistributeShapesTool,
    MoveShapesTool: MoveShapesTool,
    ShiftLayoutTool: ShiftLayoutTool,
    UpdateShapeLinksTool: UpdateShapeLinksTool
};

