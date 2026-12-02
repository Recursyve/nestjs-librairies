import { BadRequestException, Injectable } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { DefaultAccessControlAdapter, DefaultExportAdapter, DefaultTranslateAdapter } from "./adapters";
import { DataFilterService } from "./data-filter.service";
import { Attributes, Data } from "./decorators";
import { BaseFilter } from "./filter/base-filter";
import { FilterService } from "./filter/filter.service";
import { FilterQueryModel, OrderModel } from "./models/filter.model";
import { DataFilterScanner } from "./scanners/data-filter.scanner";
import { SequelizeModelScanner } from "./scanners/sequelize-model.scanner";
import { M, SequelizeUtils } from "./sequelize.utils";
import { databaseFactory } from "./test/database.factory";
import { Places } from "./test/models/places/places.model";
import { Systems } from "./test/models/systems/systems.model";

/**
 * The order and group by columns are sent by the client and used to build raw SQL literals.
 * A value that breaks out of the quoted identifier must never reach the query.
 */
const INJECTIONS = [
    // Boolean oracle: the sort direction flips with the injected condition.
    "id`*(CASE WHEN (1=1) THEN 1 ELSE -1 END),`id",
    "id` DESC, (SELECT SLEEP(5)), `id",
    "systems.id`*(CASE WHEN (1=1) THEN 1 ELSE -1 END),`id",
    "unknown_column",
    "unknownAssociation.id"
];

@Data(Places)
@Attributes(["id"])
class PlacesTest {}

@Injectable()
class PlacesTestFilter extends BaseFilter<PlacesTest> {
    public dataDefinition = PlacesTest;
}

describe("order and group by column injection", () => {
    let scanner: SequelizeModelScanner;

    beforeAll(async () => {
        await databaseFactory();
        scanner = new SequelizeModelScanner();
    });

    describe("SequelizeModelScanner", () => {
        it("still resolves declared columns, on the root model and through associations", () => {
            expect(scanner.getOrderColumnLiteral(Systems, { column: "file_number", direction: "asc" })).toBe("`Systems`.`file_number`");
            expect(scanner.getOrderColumnLiteral(Places, { column: "systems.file_number", direction: "asc" })).toBe("`systems`.`file_number`");
            expect(scanner.getGroup(Places, { column: "systems.file_number", direction: "asc" })).toEqual(["systems.id", "systems.file_number"]);
            expect(scanner.getOrderIncludes(Places, { column: "systems.file_number", direction: "asc" })).toHaveLength(1);
        });

        it.each(INJECTIONS)("rejects %p", (column) => {
            const order = { column, direction: "asc" as const };
            expect(() => scanner.getOrderColumnLiteral(Places, order)).toThrow(BadRequestException);
            expect(() => scanner.getOrder(Places, order)).toThrow(BadRequestException);
            expect(() => scanner.getGroup(Places, order)).toThrow(BadRequestException);
        });

        it("rejects an unknown column behind a valid association in the order includes", () => {
            expect(() => scanner.getOrderIncludes(Places, { column: "systems.id` --", direction: "asc" })).toThrow(BadRequestException);
        });
    });

    describe("SequelizeUtils.getGroupLiteral", () => {
        it("still resolves declared columns", () => {
            expect(SequelizeUtils.getGroupLiteral(Places as typeof M, "id")).toBe("`Places`.`id`");
            expect(SequelizeUtils.getGroupLiteral(Places as typeof M, "systems.file_number")).toBe("`systems`.`file_number`");
        });

        it.each(INJECTIONS)("rejects %p", (group) => {
            expect(() => SequelizeUtils.getGroupLiteral(Places as typeof M, group)).toThrow(BadRequestException);
        });
    });

    describe("FilterService", () => {
        let filterService: FilterService<PlacesTest>;

        beforeAll(() => {
            filterService = new FilterService<PlacesTest>(
                new DefaultAccessControlAdapter(),
                new DefaultTranslateAdapter(),
                new PlacesTestFilter(),
                new SequelizeModelScanner(),
                new DataFilterService(
                    new DataFilterScanner(),
                    new SequelizeModelScanner(),
                    new DefaultAccessControlAdapter(),
                    new DefaultTranslateAdapter(),
                    new DefaultExportAdapter()
                )
            );
        });

        it("still filters with a declared order column", async () => {
            await expect(filterService.filter({
                options: { page: { number: 0, size: 10 }, order: { column: "id", direction: "desc" } }
            } as any)).resolves.toBeDefined();
        });

        it.each(INJECTIONS)("rejects the order column %p before running a query", async (column) => {
            await expect(filterService.filter({
                options: { page: { number: 0, size: 10 }, order: { column, direction: "asc" } }
            } as any)).rejects.toThrow(BadRequestException);
        });

        it.each(INJECTIONS)("rejects the group by column %p before running a query", async (groupBy) => {
            await expect(filterService.filter({
                options: { page: { number: 0, size: 10 }, groupBy }
            } as any)).rejects.toThrow(BadRequestException);
        });

        it.each(INJECTIONS)("rejects the order column %p of an export", async (column) => {
            await expect(filterService.downloadData({
                type: "csv",
                options: { order: { column, direction: "asc" } }
            } as any)).rejects.toThrow(BadRequestException);
        });

        it.each(INJECTIONS)("rejects the group by column %p of an export", async (groupBy) => {
            await expect(filterService.downloadData({
                type: "csv",
                options: { groupBy }
            } as any)).rejects.toThrow(BadRequestException);
        });

        it("still exports with a declared order column", async () => {
            await expect(filterService.downloadData({
                type: "csv",
                options: { order: { column: "id", direction: "desc" } }
            } as any)).resolves.toBeDefined();
        });
    });

    describe("request validation", () => {
        it("accepts column paths", async () => {
            await expect(validate(plainToInstance(OrderModel, { column: "systems.file_number", direction: "asc" }))).resolves.toHaveLength(0);
            await expect(validate(plainToInstance(FilterQueryModel, { groupBy: "systems.file_number" }))).resolves.toHaveLength(0);
        });

        it.each(INJECTIONS.slice(0, 3))("rejects %p", async (value) => {
            await expect(validate(plainToInstance(OrderModel, { column: value, direction: "asc" }))).resolves.not.toHaveLength(0);
            await expect(validate(plainToInstance(FilterQueryModel, { groupBy: value }))).resolves.not.toHaveLength(0);
        });
    });
});
