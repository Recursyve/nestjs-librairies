import { BadRequestException, Injectable } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { DefaultAccessControlAdapter, DefaultExportAdapter, DefaultTranslateAdapter } from "./adapters";
import { DataFilterService } from "./data-filter.service";
import { Attributes, Data } from "./decorators";
import { BaseFilter } from "./filter/base-filter";
import { FilterService } from "./filter/filter.service";
import { FilterQueryModel } from "./models/filter.model";
import { DataFilterScanner } from "./scanners/data-filter.scanner";
import { SequelizeModelScanner } from "./scanners/sequelize-model.scanner";
import { M, SequelizeUtils } from "./sequelize.utils";
import { databaseFactory } from "./test/database.factory";
import { Places } from "./test/models/places/places.model";

/**
 * The groupBy is sent by the client and used to build a raw GROUP BY literal. A value that
 * breaks out of the quoted identifier must never reach the query.
 */
const INJECTIONS = [
    // Boolean oracle: the number of groups changes with the injected condition.
    "id`*(CASE WHEN (1=1) THEN 1 ELSE -1 END),`id",
    "id`, (SELECT SLEEP(5)), `id",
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

describe("group by column injection", () => {
    beforeAll(async () => {
        await databaseFactory();
    });

    describe("SequelizeUtils.getGroupLiteral", () => {
        it("still resolves declared columns, on the root model and through associations", () => {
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

        it("still filters with a declared group by column", async () => {
            await expect(filterService.filter({
                options: { page: { number: 0, size: 10 }, groupBy: "id" }
            } as any)).resolves.toBeDefined();
        });

        it.each(INJECTIONS)("rejects %p on filter before running a query", async (groupBy) => {
            await expect(filterService.filter({
                options: { page: { number: 0, size: 10 }, groupBy }
            } as any)).rejects.toThrow(BadRequestException);
        });

        it.each(INJECTIONS)("rejects %p on download before running a query", async (groupBy) => {
            await expect(filterService.downloadData({
                type: "csv",
                options: { groupBy }
            } as any)).rejects.toThrow(BadRequestException);
        });
    });

    describe("request validation", () => {
        it("accepts column paths", async () => {
            await expect(validate(plainToInstance(FilterQueryModel, { groupBy: "systems.file_number" }))).resolves.toHaveLength(0);
        });

        it.each(INJECTIONS.slice(0, 3))("rejects %p", async (groupBy) => {
            await expect(validate(plainToInstance(FilterQueryModel, { groupBy }))).resolves.not.toHaveLength(0);
        });
    });
});
