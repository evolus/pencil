/**
 * Tool Registry
 * Manages tool registration, discovery, and binding to McpServer instances.
 * Registers tools grouped across 6 functional catalog modules:
 * - kb-tool.js (Knowledge Base guidance tools)
 * - stencil-tool.js (Stencil collections & icon catalog tools)
 * - document-tool.js (Document inspection, rendering, and export tools)
 * - editing-tool.js (Granular canvas mutation & editing tools)
 * - prototype-tool.js (In-app prototype preview and link checks)
 * - system-tool.js (Developer diagnostic tools)
 */

var defaultLogger = require("../logger.js").defaultLogger;
var systemTool = require("./system-tool.js");
var kbTool = require("./kb-tool.js");
var stencilTool = require("./stencil-tool.js");
var documentTool = require("./document-tool.js");
var editingTool = require("./editing-tool.js");
var prototypeTool = require("./prototype-tool.js");
var devTool = require("./dev-tool.js");
var AgentFeedback = (typeof window !== "undefined" && window.AgentFeedback) ||
                    (typeof global !== "undefined" && global.AgentFeedback) ||
                    require("../../../pencil-core/common/AgentFeedbackManager.js");

var GetPencilStatusTool = systemTool.GetPencilStatusTool;
var PencilStatusTool = systemTool.PencilStatusTool;
var isDevMode = systemTool.isDevMode;

function ToolRegistry(options) {
    options = options || {};
    this.logger = options.logger || defaultLogger;
    this._tools = {};
}

ToolRegistry.prototype.register = function (tool) {
    if (!tool || !tool.name) {
        throw new Error("Invalid tool: Must have a name property");
    }
    this._tools[tool.name] = tool;
    this.logger.debug("Registered tool in registry: " + tool.name);
    return this;
};

ToolRegistry.prototype.get = function (name) {
    return this._tools[name] || null;
};

ToolRegistry.prototype.getAll = function () {
    var list = [];
    for (var k in this._tools) {
        if (this._tools.hasOwnProperty(k)) {
            list.push(this._tools[k]);
        }
    }
    return list;
};

ToolRegistry.prototype.bindToServer = function (mcpServer) {
    var self = this;
    var allTools = this.getAll();

    for (var i = 0; i < allTools.length; i++) {
        (function (tool) {
            mcpServer.registerTool(
                tool.name,
                {
                    description: tool.description,
                    inputSchema: tool.inputSchema
                },
                async function (args, extra) {
                    var timer = self.logger.startTimer("Tool \"" + tool.name + "\"", {
                        sessionId: extra ? extra.sessionId : undefined
                    });

                    var startTime = Date.now();
                    if (AgentFeedback && typeof AgentFeedback.notifyToolStart === "function") {
                        AgentFeedback.notifyToolStart(tool.name, args, { sessionId: extra ? extra.sessionId : undefined });
                    }

                    try {
                        var context = {
                            logger: self.logger,
                            extra: extra
                        };
                        var result = await tool.execute(args, context);
                        var durationMs = Date.now() - startTime;
                        timer("success");
                        if (AgentFeedback && typeof AgentFeedback.notifyToolEnd === "function") {
                            AgentFeedback.notifyToolEnd(tool.name, result, durationMs, null);
                        }
                        return result;
                    } catch (err) {
                        var durationMs = Date.now() - startTime;
                        timer("failed", { error: err.message });
                        if (AgentFeedback && typeof AgentFeedback.notifyToolEnd === "function") {
                            AgentFeedback.notifyToolEnd(tool.name, null, durationMs, err);
                        }
                        self.logger.error("Error executing tool \"" + tool.name + "\":", err, {
                            args: args,
                            sessionId: extra ? extra.sessionId : undefined
                        });
                        throw err;
                    }
                }
            );
        })(allTools[i]);
    }
};

ToolRegistry.createDefault = function (options) {
    options = options || {};
    var registry = new ToolRegistry(options);

    // Dev-only tools: only registered when Pencil is running with --enable-dev or PENCIL_ENV=development
    var devModeActive = options.devMode !== undefined ? Boolean(options.devMode) : isDevMode();
    if (devModeActive) {
        registry.register(new GetPencilStatusTool({ devMode: devModeActive }));
        registry.register(new PencilStatusTool({ devMode: devModeActive }));
        if (options.logger) {
            options.logger.debug("Dev mode active: Registered developer diagnostic tools 'get_pencil_status' and 'pencil_status'");
        }
    }

    // 1. Knowledge Base Tools
    registry.register(new kbTool.ListSkillsTool(options));
    registry.register(new kbTool.UseSkillTool(options));
    registry.register(new kbTool.ReadKnowledgeBaseDocumentTool(options));

    // 2. Stencil & Resource Catalog Tools
    registry.register(new stencilTool.ListCollectionsTool());
    registry.register(new stencilTool.GetShapeDefinitionTool());
    registry.register(new stencilTool.ListResourceCollectionsTool());
    registry.register(new stencilTool.ListResourceDirTool());
    registry.register(new stencilTool.SearchResourcesTool());
    registry.register(new stencilTool.ListShapeDefinitionsTool());
    registry.register(new stencilTool.ListShapesTool());
    registry.register(new stencilTool.GetCollectionSettingsTool());
    registry.register(new stencilTool.UpdateCollectionSettingsTool());

    // 3. Document, Page & Canvas Realization Tools
    registry.register(new documentTool.GetActiveDocumentTool());
    registry.register(new documentTool.GetPageContentTool());
    registry.register(new documentTool.ExportPageTool());
    registry.register(new documentTool.ListExportTemplatesTool());
    registry.register(new documentTool.ExportDocumentHtmlTool());
    registry.register(new documentTool.ListPagesTool());
    registry.register(new documentTool.CreatePageTool());
    registry.register(new documentTool.UpdatePageTool());
    registry.register(new documentTool.ReorderPagesTool());
    registry.register(new documentTool.RenamePageTool());
    registry.register(new documentTool.DeletePageTool());
    registry.register(new documentTool.SwitchPageTool());
    registry.register(new documentTool.RenderPreviewTool());

    // 4. Granular Editing Tools
    registry.register(new editingTool.UpdateShapesTool());
    registry.register(new editingTool.DeleteShapesTool());
    registry.register(new editingTool.InsertShapesTool());
    registry.register(new editingTool.SelectShapesTool());
    registry.register(new editingTool.FindShapesInCanvasTool());
    registry.register(new editingTool.FindShapesTool());
    registry.register(new editingTool.AlignShapesTool());
    registry.register(new editingTool.DistributeShapesTool());
    registry.register(new editingTool.MoveShapesTool());
    registry.register(new editingTool.ShiftLayoutTool());
    registry.register(new editingTool.UpdateShapeLinksTool());

    // 5. Prototype Preview Tools
    registry.register(new prototypeTool.PreviewPrototypeTool());

    // 6. Developer Collection Tools
    registry.register(new devTool.RegisterDeveloperCollectionBatchDirTool());
    registry.register(new devTool.ReloadDeveloperCollectionsTool());
    registry.register(new devTool.ListDeveloperCollectionsTool());

    return registry;
};

module.exports = {
    ToolRegistry: ToolRegistry,
    isDevMode: isDevMode
};
