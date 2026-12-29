import mongoose from "mongoose";

const connectDB = async(): Promise<void> =>{
    try{
        const mongoUri = process.env.MONGO_URI;
        if (!mongoUri) {
            throw new Error("MONGO_URI is missing from the server environment");
        }

        const connection = await mongoose.connect(mongoUri);
        console.log(`MongoDB connected: ${connection.connection.host}`)

    }catch(error){
        console.error("MongoDB connection failed:", error);
        process.exit(1);

    }
}
export default connectDB;